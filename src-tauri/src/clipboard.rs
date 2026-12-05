//! Copying to the system clipboard via `wl-copy` (wl-clipboard).

use std::io::Write;
use std::process::{Command, Stdio};

const FAILED: &str = "クリップボードにコピーできませんでした";

/// Send `bytes` (PNG data) to the clipboard as an `image/png` entry.
pub fn copy_png(bytes: &[u8]) -> Result<(), String> {
    copy(bytes, "image/png")
}

/// Send `text` to the clipboard as plain text.
pub fn copy_text(text: &str) -> Result<(), String> {
    copy(text.as_bytes(), "text/plain")
}

fn copy(bytes: &[u8], mime: &str) -> Result<(), String> {
    let mut child = Command::new("wl-copy")
        .args(["--type", mime])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("{FAILED}: {error}"))?;

    // Closing stdin is what tells wl-copy the payload is complete.
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| format!("{FAILED}: 標準入力を開けませんでした"))?;
    stdin
        .write_all(bytes)
        .map_err(|error| format!("{FAILED}: {error}"))?;
    drop(stdin);

    // wl-copy forks to serve the selection, so the parent exits once it is fed.
    let status = child.wait().map_err(|error| format!("{FAILED}: {error}"))?;
    if !status.success() {
        return Err(format!("{FAILED}: wl-copy が {status} で終了しました"));
    }
    Ok(())
}
