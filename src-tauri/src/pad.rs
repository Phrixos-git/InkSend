//! Reads the Wacom pad's ExpressKeys and the pen's side switches from evdev
//! and forwards them to the frontend.

use serde::Serialize;
use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const WACOM: &str = "056a";
const EVENT_SIZE: usize = 24;
const EV_KEY: u16 = 1;
const BTN_0: u16 = 0x100;
const BTN_STYLUS: u16 = 0x14b;
const BTN_STYLUS2: u16 = 0x14c;

/// Which evdev device of the tablet to read.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Pad,
    Pen,
}

impl Kind {
    fn suffix(self) -> &'static str {
        match self {
            Kind::Pad => " Pad",
            Kind::Pen => " Pen",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Status {
    pub state: &'static str,
    pub product: Option<String>,
}

impl Default for Status {
    fn default() -> Self {
        Self { state: "missing", product: None }
    }
}

#[derive(Default)]
pub struct Pad {
    status: Mutex<Status>,
}

impl Pad {
    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    /// Store `status`, returning whether it changed.
    fn set(&self, status: Status) -> bool {
        let mut current = self.status.lock().unwrap();
        if *current == status {
            return false;
        }
        *current = status;
        true
    }
}

#[derive(Debug, PartialEq)]
pub struct Device {
    pub node: PathBuf,
    pub product: String,
}

fn read_trim(path: PathBuf) -> String {
    fs::read_to_string(path).map(|s| s.trim().to_string()).unwrap_or_default()
}

/// Find the Wacom device of `kind` among `sys/event*/device/` and return its node under `dev`.
pub fn find(kind: Kind, sys: &Path, dev: &Path) -> Option<Device> {
    let mut names: Vec<String> = fs::read_dir(sys)
        .ok()?
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with("event"))
        .collect();
    names.sort();
    names.into_iter().find_map(|name| {
        let device = sys.join(&name).join("device");
        let found = read_trim(device.join("name")).ends_with(kind.suffix())
            && read_trim(device.join("id/vendor")) == WACOM;
        found.then(|| Device {
            node: dev.join(&name),
            product: read_trim(device.join("id/product")),
        })
    })
}

/// Turn one `input_event` into `(button, down)` for the buttons of `kind`.
pub fn parse(kind: Kind, event: &[u8; EVENT_SIZE]) -> Option<(&'static str, bool)> {
    let ty = u16::from_ne_bytes([event[16], event[17]]);
    let code = u16::from_ne_bytes([event[18], event[19]]);
    let value = i32::from_ne_bytes([event[20], event[21], event[22], event[23]]);
    if ty != EV_KEY {
        return None;
    }
    let button = button(kind, code)?;
    match value {
        1 => Some((button, true)),
        0 => Some((button, false)),
        _ => None,
    }
}

pub fn button(kind: Kind, code: u16) -> Option<&'static str> {
    match (kind, code) {
        (Kind::Pad, BTN_0) => Some("ek1"),
        (Kind::Pad, 0x101) => Some("ek2"),
        (Kind::Pad, 0x102) => Some("ek3"),
        (Kind::Pad, 0x103) => Some("ek4"),
        (Kind::Pen, BTN_STYLUS) => Some("sideLow"),
        (Kind::Pen, BTN_STYLUS2) => Some("sideUp"),
        _ => None,
    }
}

#[derive(Clone, Serialize)]
struct PadEvent {
    button: &'static str,
    down: bool,
}

/// Only the pad reports the status; the pen is part of the same tablet.
fn report(app: &AppHandle, kind: Kind, state: &'static str, product: Option<String>) {
    if kind != Kind::Pad {
        return;
    }
    let status = Status { state, product };
    if app.state::<Pad>().set(status.clone()) {
        let _ = app.emit("pad-status", status);
    }
}

fn focused(app: &AppHandle) -> bool {
    app.webview_windows().values().any(|window| window.is_focused().unwrap_or(false))
}

fn listen(app: &AppHandle, kind: Kind, mut file: File) {
    let mut event = [0u8; EVENT_SIZE];
    while file.read_exact(&mut event).is_ok() {
        let Some((button, down)) = parse(kind, &event) else { continue };
        if down && !focused(app) {
            continue;
        }
        let _ = app.emit("pad", PadEvent { button, down });
    }
}

/// Start the threads that keep looking for the pad and the pen and reading their buttons.
pub fn start(app: AppHandle) {
    for kind in [Kind::Pad, Kind::Pen] {
        let app = app.clone();
        std::thread::spawn(move || watch(&app, kind));
    }
}

fn watch(app: &AppHandle, kind: Kind) {
    loop {
        let Some(device) = find(kind, Path::new("/sys/class/input"), Path::new("/dev/input")) else {
            report(app, kind, "missing", None);
            std::thread::sleep(Duration::from_secs(2));
            continue;
        };
        match File::open(&device.node) {
            Ok(file) => {
                report(app, kind, "connected", Some(device.product));
                listen(app, kind, file);
                std::thread::sleep(Duration::from_secs(1));
            }
            Err(e) if e.kind() == ErrorKind::PermissionDenied => {
                report(app, kind, "denied", Some(device.product));
                std::thread::sleep(Duration::from_secs(2));
            }
            Err(_) => {
                report(app, kind, "missing", None);
                std::thread::sleep(Duration::from_secs(2));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_sys() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("inksend-pad-{}", uuid::Uuid::new_v4()));
        for (event, name, vendor, product) in [
            ("event3", "AT Translated Set 2 keyboard", "0001", "0001"),
            ("event15", "Wacom Intuos M Pen", "056a", "0375"),
            ("event16", "Wacom Intuos M Pad", "056a", "0375"),
            ("event20", "Other Pad", "1234", "0001"),
        ] {
            let device = dir.join(event).join("device");
            fs::create_dir_all(device.join("id")).unwrap();
            fs::write(device.join("name"), format!("{name}\n")).unwrap();
            fs::write(device.join("id/vendor"), format!("{vendor}\n")).unwrap();
            fs::write(device.join("id/product"), format!("{product}\n")).unwrap();
        }
        dir
    }

    fn event(kind: u16, code: u16, value: i32) -> [u8; EVENT_SIZE] {
        let mut buf = [0u8; EVENT_SIZE];
        buf[16..18].copy_from_slice(&kind.to_ne_bytes());
        buf[18..20].copy_from_slice(&code.to_ne_bytes());
        buf[20..24].copy_from_slice(&value.to_ne_bytes());
        buf
    }

    #[test]
    fn finds_the_wacom_pad_and_pen() {
        let sys = fake_sys();
        let pad = find(Kind::Pad, &sys, Path::new("/dev/input"));
        let pen = find(Kind::Pen, &sys, Path::new("/dev/input"));
        fs::remove_dir_all(&sys).unwrap();
        assert_eq!(
            pad,
            Some(Device { node: PathBuf::from("/dev/input/event16"), product: "0375".to_string() })
        );
        assert_eq!(
            pen,
            Some(Device { node: PathBuf::from("/dev/input/event15"), product: "0375".to_string() })
        );
    }

    #[test]
    fn finds_nothing_without_a_pad() {
        let sys = fake_sys();
        fs::remove_dir_all(sys.join("event16")).unwrap();
        let found = find(Kind::Pad, &sys, Path::new("/dev/input"));
        fs::remove_dir_all(&sys).unwrap();
        assert_eq!(found, None);
        assert_eq!(find(Kind::Pad, Path::new("/nonexistent-inksend"), Path::new("/dev/input")), None);
    }

    #[test]
    fn parses_button_presses_and_releases() {
        assert_eq!(parse(Kind::Pad, &event(EV_KEY, 0x100, 1)), Some(("ek1", true)));
        assert_eq!(parse(Kind::Pad, &event(EV_KEY, 0x103, 0)), Some(("ek4", false)));
        assert_eq!(parse(Kind::Pad, &event(EV_KEY, 0x101, 2)), None);
        assert_eq!(parse(Kind::Pad, &event(EV_KEY, 0x104, 1)), None);
        assert_eq!(parse(Kind::Pad, &event(EV_KEY, 0x14b, 1)), None);
        assert_eq!(parse(Kind::Pad, &event(0, 0x100, 1)), None);
        assert_eq!(parse(Kind::Pen, &event(EV_KEY, 0x14b, 1)), Some(("sideLow", true)));
        assert_eq!(parse(Kind::Pen, &event(EV_KEY, 0x14c, 0)), Some(("sideUp", false)));
        assert_eq!(parse(Kind::Pen, &event(EV_KEY, 0x14a, 1)), None);
    }

    #[test]
    fn maps_codes_to_buttons_by_device() {
        assert_eq!(button(Kind::Pad, 0x100), Some("ek1"));
        assert_eq!(button(Kind::Pad, 0x101), Some("ek2"));
        assert_eq!(button(Kind::Pad, 0x102), Some("ek3"));
        assert_eq!(button(Kind::Pad, 0x103), Some("ek4"));
        assert_eq!(button(Kind::Pad, 0xff), None);
        assert_eq!(button(Kind::Pen, 0x14b), Some("sideLow"));
        assert_eq!(button(Kind::Pen, 0x14c), Some("sideUp"));
        assert_eq!(button(Kind::Pen, 0x100), None);
    }

    #[test]
    fn reports_only_changes() {
        let pad = Pad::default();
        assert!(!pad.set(Status::default()));
        assert!(pad.set(Status { state: "denied", product: Some("0375".to_string()) }));
        assert!(!pad.set(Status { state: "denied", product: Some("0375".to_string()) }));
        assert_eq!(pad.status().state, "denied");
    }
}
