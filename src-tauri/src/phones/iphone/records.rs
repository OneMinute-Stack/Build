//! The phone list contains only metadata. Pairing material goes in the Mac's Keychain.
use super::Result;
use idevice::remote_pairing::RpPairingFile;
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    io::{ErrorKind, Write},
    path::Path,
};
use uuid::Uuid;
use zeroize::Zeroizing;

const SERVICE: &str = if cfg!(debug_assertions) {
    "com.oneminutestack.build.development.iphone"
} else {
    "com.oneminutestack.build.iphone"
};
const STORE_ERROR: &str =
    "Couldn’t update saved iPhones. Check your Mac’s Keychain and folder permissions.";
pub const REPAIR: &str = "Pair this iPhone again. Choose Connect, then iOS.";

#[derive(Serialize, Deserialize, Clone)]
pub struct Phone {
    pub id: String,
    pub udid: String,
    pub name: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    key: Option<String>,
}

impl Phone {
    pub fn new(udid: String, name: String, model: String) -> Result<Self> {
        if !valid_id(&udid) || !model.starts_with("iPhone") {
            return Err("Choose an iPhone running iOS 27 or later.".into());
        }
        Ok(Self {
            id: udid.clone(),
            udid,
            name,
            model: Some(model),
            key: None,
        })
    }

    pub fn public(&self) -> Value {
        json!({"name":self.name,"id":self.id})
    }

    pub async fn credentials(&self, root: &Path) -> Result<RpPairingFile> {
        let key = self.key.clone();
        let dir = root.join("home/.pymobiledevice3");
        let ids = [self.id.clone(), self.udid.clone()];
        tokio::task::spawn_blocking(move || {
            let raw = if let Some(key) = key {
                get_generic_password(SERVICE, &key)
                    .map_err(|_| "Unlock your Mac’s Keychain or pair the iPhone again.")?
            } else {
                ids.iter()
                    .find_map(|id| std::fs::read(dir.join(format!("remote_{id}.plist"))).ok())
                    .ok_or(REPAIR)?
            };
            decode(&Zeroizing::new(raw))
        })
        .await
        .map_err(|_| STORE_ERROR)?
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

// Older wireless records use different names for the host identifier and the peer discovery key.
// A cable record without a host identity needs a fresh pairing. Never manufacture a trusted identity.
fn decode(bytes: &[u8]) -> Result<RpPairingFile> {
    let mut fields: plist::Dictionary = plist::from_bytes(bytes).map_err(|_| REPAIR)?;
    for (from, to) in [
        ("host_identifier", "identifier"),
        ("peer_alt_irk", "alt_irk"),
    ] {
        if let Some(value) = fields.remove(from) {
            fields.insert(to.into(), value);
        }
    }
    let mut data = Zeroizing::new(Vec::new());
    plist::to_writer_binary(&mut *data, &fields).map_err(|_| REPAIR)?;
    let record = RpPairingFile::from_bytes(&data).map_err(|_| REPAIR)?;
    if record.alt_irk().map(<[u8]>::len) != Some(16)
        || record.identifier().is_empty()
        || record.e_private_key.verifying_key() != record.e_public_key
    {
        return Err(REPAIR.into());
    }
    Ok(record)
}

pub async fn list(root: &Path) -> Result<Vec<Phone>> {
    let raw = match tokio::fs::read(root.join("phones.json")).await {
        Ok(raw) => raw,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err(STORE_ERROR.into()),
    };
    let phones: Vec<Phone> = serde_json::from_slice(&raw).map_err(|_| STORE_ERROR)?;
    if phones
        .iter()
        .any(|p| !valid_id(&p.udid) || !valid_id(&p.id))
    {
        return Err(STORE_ERROR.into());
    }
    Ok(phones)
}

fn write(root: &Path, phones: &[Phone]) -> std::io::Result<()> {
    std::fs::create_dir_all(root)?;
    let mut file = tempfile::NamedTempFile::new_in(root)?;
    serde_json::to_writer(&mut file, phones)?;
    file.flush()?;
    file.persist(root.join("phones.json"))?;
    Ok(())
}

pub async fn save(
    root: &Path,
    mut phones: Vec<Phone>,
    mut phone: Phone,
    record: RpPairingFile,
    host_irk: Option<[u8; 16]>,
) -> Result<Phone> {
    let root = root.to_owned();
    tokio::task::spawn_blocking(move || {
        let mut fields: plist::Dictionary =
            plist::from_bytes(&record.to_bytes()).map_err(|_| STORE_ERROR)?;
        if let Some(irk) = host_irk {
            fields.insert("host_alt_irk".into(), plist::Value::Data(irk.to_vec()));
        }
        let mut raw = Zeroizing::new(Vec::new());
        plist::to_writer_binary(&mut *raw, &fields).map_err(|_| STORE_ERROR)?;
        decode(&raw)?;
        let key = Uuid::new_v4().to_string();
        set_generic_password(SERVICE, &key, &raw).map_err(|_| STORE_ERROR)?;
        phone.key = Some(key.clone());
        let mut old_keys = vec![];
        phones.retain(|p| {
            if p.udid != phone.udid && p.id != phone.id {
                return true;
            }
            phone.id.clone_from(&p.id);
            old_keys.extend(p.key.clone());
            false
        });
        phones.push(phone.clone());
        if write(&root, &phones).is_err() {
            let _ = delete_generic_password(SERVICE, &key);
            return Err(STORE_ERROR.into());
        }
        for old in old_keys {
            let _ = delete_generic_password(SERVICE, &old);
        }
        Ok(phone)
    })
    .await
    .map_err(|_| STORE_ERROR)?
}

pub async fn forget(root: &Path, mut phones: Vec<Phone>, id: &str) -> Result<Vec<Phone>> {
    let index = phones.iter().position(|p| p.id == id).ok_or(REPAIR)?;
    let removed = phones.remove(index);
    let root = root.to_owned();
    tokio::task::spawn_blocking(move || {
        if let Some(key) = removed.key
            && let Err(e) = delete_generic_password(SERVICE, &key)
            && e.code() != -25300
        {
            return Err(STORE_ERROR.into());
        }
        // Only Build's private records. Never unpair the system USB host or remove another app's keys.
        for id in [removed.id, removed.udid] {
            for name in [format!("remote_{id}.plist"), format!("{id}.plist")] {
                if let Err(e) = std::fs::remove_file(root.join("home/.pymobiledevice3").join(name))
                    && e.kind() != ErrorKind::NotFound
                {
                    return Err(STORE_ERROR.into());
                }
            }
        }
        write(&root, &phones).map_err(|_| STORE_ERROR)?;
        Ok(phones)
    })
    .await
    .map_err(|_| STORE_ERROR)?
}
