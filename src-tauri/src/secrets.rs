//! API keys for model provider servers.
//!
//! Keys live in the OS credential store (Secret Service on Linux). When the
//! store cannot be used, they are kept in memory until the app exits.

use std::collections::HashMap;
use std::sync::Mutex;

const SERVICE: &str = "local.inksend.app";

#[derive(Default)]
pub struct Secrets {
    memory: Mutex<HashMap<String, String>>,
}

fn entry(server_id: &str) -> Option<keyring::v1::Entry> {
    keyring::v1::Entry::new(SERVICE, server_id).ok()
}

impl Secrets {
    fn memory(&self) -> std::sync::MutexGuard<'_, HashMap<String, String>> {
        self.memory.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Store `key`. Returns `"keyring"` or `"memory"` for where it went.
    pub fn set(&self, server_id: &str, key: &str) -> Result<&'static str, String> {
        if let Some(entry) = entry(server_id) {
            if entry.set_password(key).is_ok() {
                self.memory().remove(server_id);
                return Ok("keyring");
            }
        }
        self.memory().insert(server_id.to_string(), key.to_string());
        Ok("memory")
    }

    pub fn get(&self, server_id: &str) -> Option<String> {
        if let Some(key) = self.memory().get(server_id) {
            return Some(key.clone());
        }
        entry(server_id).and_then(|entry| entry.get_password().ok())
    }

    /// Forget the key everywhere. A missing key is not an error.
    pub fn delete(&self, server_id: &str) -> Result<(), String> {
        self.memory().remove(server_id);
        if let Some(entry) = entry(server_id) {
            let _ = entry.delete_credential();
        }
        Ok(())
    }

    pub fn has(&self, server_id: &str) -> bool {
        self.get(server_id).is_some_and(|key| !key.is_empty())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_key_is_found_and_forgotten() {
        let secrets = Secrets::default();
        let id = "test-memory-only";
        secrets.memory().insert(id.to_string(), "sk-test".to_string());
        assert!(secrets.has(id));
        assert_eq!(secrets.get(id).as_deref(), Some("sk-test"));
        secrets.delete(id).unwrap();
        assert!(secrets.memory().get(id).is_none());
    }

    #[test]
    fn empty_memory_key_does_not_count() {
        let secrets = Secrets::default();
        secrets.memory().insert("test-empty".to_string(), String::new());
        assert!(!secrets.has("test-empty"));
    }
}
