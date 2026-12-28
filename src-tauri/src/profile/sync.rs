use super::records::{aggregate, Transcript, Usage};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Serialize)]
pub struct Report {
    pub rows: Vec<Usage>,
    pub partial: bool,
}

fn configured(name: &str, home: &Path, defaults: Vec<PathBuf>) -> Vec<PathBuf> {
    configured_paths(&std::env::var(name).unwrap_or_default(), home, defaults)
}

fn configured_paths(value: &str, home: &Path, defaults: Vec<PathBuf>) -> Vec<PathBuf> {
    let paths: Vec<_> = value
        .split(',')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(|p| {
            p.strip_prefix("~/")
                .map(|rest| home.join(rest))
                .unwrap_or_else(|| PathBuf::from(p))
        })
        .collect();
    if paths.is_empty() {
        defaults
    } else {
        paths
    }
}

pub(super) fn sources(home: &Path, base: &Path) -> Vec<(PathBuf, bool)> {
    let mut dirs = vec![];
    let xdg = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".config"));
    for dir in configured("CODEX_HOME", home, vec![home.join(".codex")])
        .into_iter()
        .chain([base.join("codex")])
    {
        for name in ["sessions", "archived_sessions"] {
            dirs.push((dir.join(name), false));
        }
    }
    for dir in configured(
        "CLAUDE_CONFIG_DIR",
        home,
        vec![home.join(".claude"), xdg.join("claude")],
    )
    .into_iter()
    .chain([base.join("claude")])
    {
        dirs.push((
            if dir.ends_with("projects") {
                dir
            } else {
                dir.join("projects")
            },
            true,
        ));
    }
    dirs
}

#[derive(Default)]
pub struct Index {
    root: PathBuf,
    files: HashMap<PathBuf, Cursor>,
}

#[derive(Default)]
struct Cursor {
    stamp: Option<(u64, SystemTime)>,
    offset: u64,
    boundary: u64,
    log: Transcript,
}

// A small fingerprint guards against truncation followed by regrowth.
// No prompts, transcript lines or credentials are retained in the index.
fn boundary(file: &mut fs::File, offset: u64) -> io::Result<u64> {
    use std::hash::{Hash, Hasher};
    let mut buf = [0; 128];
    let n = offset.min(buf.len() as u64) as usize;
    file.seek(SeekFrom::Start(offset - n as u64))?;
    file.read_exact(&mut buf[..n])?;
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    buf.hash(&mut hash);
    Ok(hash.finish())
}

impl Cursor {
    fn update(&mut self, path: &Path, root: &Path, claude: bool) -> io::Result<()> {
        let meta = path.metadata()?;
        let stamp = (meta.len(), meta.modified()?);
        if self.stamp == Some(stamp) {
            return Ok(());
        }
        let mut file = fs::File::open(path)?;
        if self.stamp.is_none_or(|old| old.0 >= stamp.0)
            || boundary(&mut file, self.offset)? != self.boundary
        {
            *self = Self::default();
        }
        file.seek(SeekFrom::Start(self.offset))?;
        let mut reader = BufReader::with_capacity(65536, (&mut file).take(stamp.0 - self.offset));
        let mut line = String::new();
        while !self.log.unrelated() {
            line.clear();
            let n = reader.read_line(&mut line)?;
            if n == 0 {
                break;
            }
            if !line.ends_with('\n') && serde_json::from_str::<serde_json::Value>(&line).is_err() {
                break;
            }
            self.log.line(&line, root, claude);
            self.offset += n as u64;
        }
        self.boundary = boundary(&mut file, self.offset)?;
        self.stamp = Some(stamp);
        Ok(())
    }
}

impl Index {
    pub(super) fn refresh(&mut self, root: &Path, dirs: &[(PathBuf, bool)]) -> Report {
        if self.root != root {
            self.files.clear();
            self.root = root.into();
        }
        let mut seen = HashSet::new();
        let mut partial = false;
        let mut stack = vec![];
        for (dir, claude) in dirs {
            match dir.canonicalize() {
                Ok(path) => stack.push((path, *claude)),
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(_) => partial = true,
            }
        }
        while let Some((dir, claude)) = stack.pop() {
            let Ok(entries) = fs::read_dir(dir) else {
                partial = true;
                continue;
            };
            for entry in entries {
                let Ok(entry) = entry else {
                    partial = true;
                    continue;
                };
                let Ok(kind) = entry.file_type() else {
                    partial = true;
                    continue;
                };
                let path = entry.path();
                if kind.is_dir() {
                    stack.push((path, claude));
                    continue;
                }
                if !kind.is_file()
                    || !path.extension().is_some_and(|ext| ext == "jsonl")
                    || !seen.insert(path.clone())
                {
                    continue;
                }
                let cursor = self.files.entry(path.clone()).or_default();
                if cursor.update(&path, root, claude).is_err() {
                    partial = true;
                    self.files.remove(&path);
                } else if !cursor.log.unrelated() {
                    partial |=
                        cursor.log.partial || cursor.stamp.is_some_and(|s| s.0 > cursor.offset);
                }
            }
        }
        self.files.retain(|path, _| seen.contains(path));
        let rows = aggregate(self.files.values().map(|cursor| &cursor.log));
        Report { rows, partial }
    }
}
