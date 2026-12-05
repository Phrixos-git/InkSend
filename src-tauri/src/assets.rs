//! Storage for pasted images.
//!
//! Images are kept in an `assets` sub directory of the app data dir under a
//! generated UUID file name, so the frontend only ever has to remember that
//! name. [`read`] therefore rejects anything that is not a plain file name.

use std::fs;
use std::path::Path;
use uuid::Uuid;

const ASSETS_DIR: &str = "assets";

/// Image formats the editor can embed.
const EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "svg"];

/// Write `bytes` to `assets/<uuid>.<ext>` and return the generated file name.
pub fn save(dir: &Path, bytes: &[u8], ext: &str) -> Result<String, String> {
    let ext = ext.to_lowercase();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("未対応の画像形式です: {ext}"));
    }

    let assets = dir.join(ASSETS_DIR);
    fs::create_dir_all(&assets).map_err(|error| error.to_string())?;

    let name = format!("{}.{ext}", Uuid::new_v4());
    fs::write(assets.join(&name), bytes).map_err(|error| error.to_string())?;
    Ok(name)
}

/// Read `assets/<name>` after checking `name` cannot escape that directory.
pub fn read(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err(format!("不正なファイル名です: {name}"));
    }
    fs::read(dir.join(ASSETS_DIR).join(name)).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir() -> PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("inksend-assets-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn save_then_read_roundtrips_bytes() {
        let dir = temp_dir();
        let bytes = b"\x89PNG fake image".to_vec();

        let name = save(&dir, &bytes, "png").unwrap();

        assert!(name.ends_with(".png"));
        assert!(dir.join(ASSETS_DIR).join(&name).is_file());
        assert_eq!(read(&dir, &name).unwrap(), bytes);
    }

    #[test]
    fn save_lowercases_the_extension_and_creates_the_directory() {
        let dir = temp_dir();
        assert!(!dir.join(ASSETS_DIR).exists());

        let name = save(&dir, b"svg", "SVG").unwrap();

        assert!(name.ends_with(".svg"));
        assert_eq!(read(&dir, &name).unwrap(), b"svg");
    }

    #[test]
    fn save_rejects_unknown_extensions() {
        let dir = temp_dir();
        assert!(save(&dir, b"x", "exe").is_err());
        assert!(save(&dir, b"x", "").is_err());
        assert!(fs::read_dir(dir.join(ASSETS_DIR)).is_err());
    }

    #[test]
    fn read_rejects_names_that_are_not_plain_file_names() {
        let dir = temp_dir();
        let names = [
            "",
            "..",
            "../state.json",
            "a/../b.png",
            "sub/dir.png",
            "..\\state.json",
        ];
        for name in names {
            assert!(read(&dir, name).is_err(), "{name} should be rejected");
        }
    }

    #[test]
    fn read_missing_asset_is_an_error() {
        let dir = temp_dir();
        assert!(read(&dir, "00000000-0000-4000-8000-000000000000.png").is_err());
    }
}
