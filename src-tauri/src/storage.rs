//! Atomic persistence of the app's JSON state file.
//!
//! Writes go through a temporary file that is fsync'd before being renamed onto
//! the real state file, so a crash mid-write can never leave a half-written
//! `state.json`. A caller that reads unparsable state can move it aside with
//! [`quarantine`] instead of silently discarding it.

use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::Path;

const STATE_FILE: &str = "state.json";
const TEMP_FILE: &str = "state.json.tmp";
const BROKEN_FILE: &str = "state.broken.json";

/// Read `state.json`, returning `Ok(None)` when it has not been written yet.
pub fn load(dir: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(dir.join(STATE_FILE)) {
        Ok(json) => Ok(Some(json)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

/// Write `json` to `state.json`, replacing any previous contents atomically.
pub fn save(dir: &Path, json: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;

    let temp = dir.join(TEMP_FILE);
    let result = (|| -> std::io::Result<()> {
        let mut file = File::create(&temp)?;
        file.write_all(json.as_bytes())?;
        file.sync_all()?;
        fs::rename(&temp, dir.join(STATE_FILE))
    })();

    result.map_err(|error| {
        // The rename did not happen, so the temp file would be orphaned.
        let _ = fs::remove_file(&temp);
        error.to_string()
    })
}

/// Move an unreadable `state.json` to `state.broken.json`, replacing any file
/// already quarantined there. A missing state file is not an error.
pub fn quarantine(dir: &Path) -> Result<(), String> {
    match fs::rename(dir.join(STATE_FILE), dir.join(BROKEN_FILE)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir() -> PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("inksend-storage-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn load_returns_none_when_state_is_missing() {
        assert_eq!(load(&temp_dir()).unwrap(), None);
    }

    #[test]
    fn save_then_load_roundtrips_json() {
        let dir = temp_dir();
        save(&dir, r#"{"a":1}"#).unwrap();
        assert_eq!(load(&dir).unwrap().as_deref(), Some(r#"{"a":1}"#));
        assert!(!dir.join(TEMP_FILE).exists());
    }

    #[test]
    fn save_replaces_existing_state() {
        let dir = temp_dir();
        save(&dir, "old").unwrap();
        save(&dir, "new").unwrap();
        assert_eq!(load(&dir).unwrap().as_deref(), Some("new"));
    }

    #[test]
    fn quarantine_moves_state_aside() {
        let dir = temp_dir();
        save(&dir, "broken").unwrap();
        quarantine(&dir).unwrap();
        assert_eq!(load(&dir).unwrap(), None);
        assert_eq!(fs::read_to_string(dir.join(BROKEN_FILE)).unwrap(), "broken");
    }

    #[test]
    fn quarantine_overwrites_previous_broken_copy() {
        let dir = temp_dir();
        save(&dir, "first").unwrap();
        quarantine(&dir).unwrap();
        save(&dir, "second").unwrap();
        quarantine(&dir).unwrap();
        assert_eq!(fs::read_to_string(dir.join(BROKEN_FILE)).unwrap(), "second");
    }

    #[test]
    fn quarantine_without_state_is_a_noop() {
        let dir = temp_dir();
        fs::create_dir_all(&dir).unwrap();
        quarantine(&dir).unwrap();
    }
}
