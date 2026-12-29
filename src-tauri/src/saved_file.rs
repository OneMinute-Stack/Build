//! Replacing a saved file in one step, so that a crash never leaves half of it.
use std::{fs::File, io, path::Path, thread::sleep, time::Duration};
use tempfile::NamedTempFile;

/// Put a finished temporary file in its place. Windows refuses this while another program, such
/// as antivirus or backup software, has the old file open. That usually lasts milliseconds.
pub fn replace(mut file: NamedTempFile, path: impl AsRef<Path>) -> io::Result<File> {
    let mut pauses = [10, 20, 40, 80, 160].into_iter();
    loop {
        let error = match file.persist(path.as_ref()) {
            Ok(file) => return Ok(file),
            Err(error) => error,
        };
        let pause = pauses.next().filter(|_| cfg!(windows) && crate::provider_install::busy(&error.error));
        let Some(pause) = pause else { return Err(error.error) };
        file = error.file;
        sleep(Duration::from_millis(pause));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn replaces_the_old_file_or_leaves_it_alone() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("board.json");
        std::fs::write(&path, "old").unwrap();
        let mut file = NamedTempFile::new_in(&directory).unwrap();
        file.write_all(b"new").unwrap();
        replace(file, &path).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new");

        // A folder in the way is not something that passes.
        let folder = directory.path().join("folder");
        std::fs::create_dir(&folder).unwrap();
        assert!(replace(NamedTempFile::new_in(&directory).unwrap(), &folder).is_err());
        assert_eq!(std::fs::read_dir(&directory).unwrap().count(), 2, "no temporary file is left");
    }
}
