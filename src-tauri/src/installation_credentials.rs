//! Persistent installation identity. Access failures never rotate credentials.
use aws_lc_rs::{rand::SystemRandom, signature::Ed25519KeyPair};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub fn load_key(origin: &str, authorize: bool) -> Result<Ed25519KeyPair, &'static str> {
    let service = if cfg!(debug_assertions) {
        "com.oneminutestack.build.installation.dev"
    } else {
        "com.oneminutestack.build.installation"
    };
    let account = URL_SAFE_NO_PAD.encode(Sha256::digest(origin.as_bytes()));
    let bytes = read_or_create(service, &account, authorize)?;
    Ed25519KeyPair::from_pkcs8(&bytes).map_err(|_| "credential-key")
}

/// Signed by an Apple developer, not only for this computer.
#[cfg(target_os = "macos")]
pub fn is_signed() -> bool {
    use security_framework::os::macos::code_signing::{Flags, SecCode, SecRequirement};
    "anchor apple generic and certificate leaf[subject.OU] exists"
        .parse::<SecRequirement>()
        .and_then(|requirement| SecCode::for_self(Flags::NONE)?.check_validity(Flags::NONE, &requirement))
        .is_ok()
}

#[cfg(all(target_os = "macos", not(feature = "e2e")))]
fn read_or_create(
    service: &str,
    account: &str,
    authorize: bool,
) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    use security_framework::os::macos::keychain::{SecKeychain, SecPreferencesDomain};
    // An ad hoc signature is bound to a single code hash. Do not create another
    // installation credential that the next rebuild will be unable to read.
    if !is_signed() {
        return Err("credential-signing");
    }

    // The session's lock serializes these process-wide interaction settings. Only an
    // explicit recovery click permits macOS to authorize an existing item.
    let _interaction =
        if !authorize && SecKeychain::user_interaction_allowed().map_err(store_error)? {
            Some(SecKeychain::disable_user_interaction().map_err(store_error)?)
        } else {
            None
        };
    let keychain =
        SecKeychain::default_for_domain(SecPreferencesDomain::User).map_err(store_error)?;
    match keychain.find_generic_password(service, account) {
        Ok((bytes, _)) => return Ok(Zeroizing::new(bytes.to_vec())),
        Err(error) if error.code() == -25300 => {} // errSecItemNotFound only
        Err(error) => return Err(store_error(error)),
    }
    let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| "key-generation")?;
    // Add, never upsert. Two newly opened windows/processes must not overwrite
    // one another's identity and split their server-side quota history.
    match keychain.add_generic_password(service, account, key.as_ref()) {
        Ok(()) => {}
        Err(error) if error.code() == -25299 => {} // Another process won creation.
        Err(error) => return Err(store_error(error)),
    }
    keychain
        .find_generic_password(service, account)
        .map(|(bytes, _)| Zeroizing::new(bytes.to_vec()))
        .map_err(store_error)
}

#[cfg(all(target_os = "macos", not(feature = "e2e")))]
fn store_error(error: security_framework::base::Error) -> &'static str {
    match error.code() {
        -25308 | -25293 | -128 => "credential-access",
        _ => "credential-store",
    }
}

#[cfg(all(not(target_os = "macos"), not(feature = "e2e")))]
fn read_or_create(
    service: &str,
    account: &str,
    _authorize: bool,
) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    let entry = keyring::Entry::new(service, account).map_err(|_| "credential-store")?;
    match entry.get_secret() {
        Ok(bytes) => Ok(Zeroizing::new(bytes)),
        Err(keyring::Error::NoEntry) => {
            let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
                .map_err(|_| "key-generation")?;
            entry
                .set_secret(key.as_ref())
                .map_err(|_| "credential-store")?;
            entry
                .get_secret()
                .map(Zeroizing::new)
                .map_err(|_| "credential-store")
        }
        Err(_) => Err("credential-access"),
    }
}

// Test runs keep their throwaway identity with their other files, never in the
// system credential store.
#[cfg(feature = "e2e")]
fn read_or_create(
    _service: &str,
    account: &str,
    _authorize: bool,
) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    let path = crate::e2e::directory().join(format!("credential-{account}"));
    if !path.is_file() {
        let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| "key-generation")?;
        std::fs::write(&path, key.as_ref()).map_err(|_| "credential-store")?;
    }
    std::fs::read(path).map(Zeroizing::new).map_err(|_| "credential-access")
}
