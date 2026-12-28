use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Deserialize, Serialize)]
struct Profile {
    email: Option<String>,
    name: Option<String>,
    expires_at: u64,
}

#[derive(Default)]
pub struct ProfileCache {
    path: Option<PathBuf>,
    profile: Option<Profile>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl ProfileCache {
    pub fn load(path: PathBuf) -> Self {
        let profile = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Profile>(&bytes).ok())
            // Without an account identifier, only cache within the running process.
            .filter(|profile| profile.email.is_some())
            // Discard old day-long negative entries created before the shorter retry policy.
            .filter(|profile| profile.name.is_some() || profile.expires_at <= now() + 5 * 60);
        Self {
            path: Some(path),
            profile,
        }
    }

    pub fn get(&self, email: Option<&str>) -> Option<Option<String>> {
        self.profile
            .as_ref()
            .filter(|profile| profile.email.as_deref() == email && profile.expires_at > now())
            .map(|profile| profile.name.clone())
    }

    pub fn store(&mut self, email: Option<&str>, name: Option<String>, ttl_seconds: u64) {
        self.profile = Some(Profile {
            email: email.map(str::to_owned),
            name,
            expires_at: now() + ttl_seconds,
        });
        let Some(path) = &self.path else {
            return;
        };
        if email.is_none() {
            let _ = fs::remove_file(path);
            return;
        }
        // This cache contains profile metadata only, never credentials. Cache I/O is best effort.
        let save = || -> std::io::Result<()> {
            let bytes = serde_json::to_vec(self.profile.as_ref().unwrap())?;
            let temp = path.with_extension("tmp");
            let mut options = fs::OpenOptions::new();
            options.create(true).truncate(true).write(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&temp)?;
            file.write_all(&bytes)?;
            file.sync_all()?;
            fs::rename(temp, path)
        };
        let _ = save();
    }

    pub fn clear(&mut self) {
        self.profile = None;
        if let Some(path) = &self.path {
            let _ = fs::remove_file(path);
        }
    }
}
