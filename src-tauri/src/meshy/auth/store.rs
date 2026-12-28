// Keep OAuth data out of the webview, project and synced chat history.
// The installation key is private to the local OS user, not a hardware-backed vault.
use super::Session;
use aws_lc_rs::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use std::{
    fs,
    io::{self, Write},
    path::Path,
};
use tempfile::NamedTempFile;

const AAD: &[u8] = b"oneminute-build:meshy:1";
const FILE: &str = "session.bin";

fn read_private(path: &Path) -> io::Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() || meta.len() > 128 * 1024 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o077 != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    fs::read(path)
}

fn key(dir: &Path, create: bool) -> io::Result<LessSafeKey> {
    let path = dir.join("installation.key");
    if create && !path.try_exists()? {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|_| io::ErrorKind::Other)?;
        let mut file = NamedTempFile::new_in(dir)?;
        file.write_all(&bytes)?;
        file.as_file().sync_all()?;
        if let Err(e) = file.persist_noclobber(&path) {
            if e.error.kind() != io::ErrorKind::AlreadyExists {
                return Err(e.error);
            }
        }
    }
    UnboundKey::new(&AES_256_GCM, &read_private(&path)?)
        .map(LessSafeKey::new)
        .map_err(|_| io::ErrorKind::InvalidData.into())
}

pub(super) fn save(dir: &Path, session: &Session) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(dir)?;
    if !fs::symlink_metadata(dir)?.is_dir() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut nonce = [0u8; 12];
    getrandom::fill(&mut nonce).map_err(|_| io::ErrorKind::Other)?;
    let mut data = serde_json::to_vec(session)?;
    key(dir, true)?
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(AAD),
            &mut data,
        )
        .map_err(|_| io::ErrorKind::InvalidData)?;
    let mut file = NamedTempFile::new_in(dir)?;
    file.write_all(&nonce)?;
    file.write_all(&data)?;
    file.as_file().sync_all()?;
    file.persist(dir.join(FILE))?;
    Ok(())
}

pub(super) fn load(dir: &Path) -> io::Result<Option<Session>> {
    let mut data = match read_private(&dir.join(FILE)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        result => result?,
    };
    if data.len() < 28 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let (nonce, body) = data.split_at_mut(12);
    let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| io::ErrorKind::InvalidData)?;
    let bytes = key(dir, false)?
        .open_in_place(nonce, Aad::from(AAD), body)
        .map_err(|_| io::ErrorKind::InvalidData)?;
    Ok(Some(serde_json::from_slice(bytes)?))
}

pub(super) fn clear(dir: &Path) {
    let _ = fs::remove_file(dir.join(FILE));
}
