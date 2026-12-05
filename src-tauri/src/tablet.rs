//! On Hyprland, maps the Wacom tablet onto the InkSend window while it is focused.

use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager};

const TICK: Duration = Duration::from_millis(300);

/// A tablet as Hyprland names it, with its surface size in mm.
#[derive(Clone, Debug, PartialEq)]
pub struct Device {
    pub name: String,
    pub size: (f64, f64),
}

/// A window in Hyprland's logical layout coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
}

type Mapping = (Rect, Vec<Device>);

#[derive(Default)]
pub struct Tablet {
    on: AtomicBool,
    applied: Mutex<Option<Mapping>>,
}

impl Tablet {
    pub fn set_on(&self, on: bool) {
        self.on.store(on, Ordering::Relaxed);
    }

    /// Put back every tablet this app has mapped.
    pub fn reset(&self) {
        if let Some(path) = socket() {
            self.apply(&path, None);
        }
    }

    /// Bring Hyprland in line with what the mapping should be now.
    fn sync(&self, path: &PathBuf) {
        match self.wanted(path) {
            Ok(wanted) => self.apply(path, wanted),
            Err(e) => eprintln!("tablet: {e}"),
        }
    }

    fn wanted(&self, path: &PathBuf) -> io::Result<Option<Mapping>> {
        if !self.on.load(Ordering::Relaxed) {
            return Ok(None);
        }
        let Some(rect) = parse_window(&request(path, "j/activewindow")?, std::process::id()) else {
            return Ok(None);
        };
        let devices = parse_tablets(&request(path, "devices")?);
        Ok((!devices.is_empty()).then_some((rect, devices)))
    }

    fn apply(&self, path: &PathBuf, wanted: Option<Mapping>) {
        let mut applied = self.applied.lock().unwrap();
        // Checked under the lock so a mapping found just before turning off is never applied.
        let wanted = wanted.filter(|_| self.on.load(Ordering::Relaxed));
        if *applied == wanted {
            return;
        }
        let mapped: Vec<&Device> = wanted.iter().flat_map(|(_, devices)| devices).collect();
        let stale = applied.iter().flat_map(|(_, devices)| devices).filter(|d| !mapped.contains(d));
        let mut code: Vec<String> = stale.map(reset_lua).collect();
        if let Some((rect, devices)) = &wanted {
            code.extend(devices.iter().map(|d| map_lua(d, *rect)));
        }
        for lua in code {
            match request(path, &format!("eval {lua}")) {
                Ok(reply) if reply.trim() == "ok" => {}
                Ok(reply) => eprintln!("tablet: {}", reply.trim()),
                Err(e) => eprintln!("tablet: {e}"),
            }
        }
        *applied = wanted;
    }
}

/// Hyprland's control socket, when running under Hyprland.
fn socket() -> Option<PathBuf> {
    let signature = std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE")?;
    let runtime = std::env::var_os("XDG_RUNTIME_DIR")?;
    Some(PathBuf::from(runtime).join("hypr").join(signature).join(".socket.sock"))
}

fn request(path: &PathBuf, req: &str) -> io::Result<String> {
    let mut stream = UnixStream::connect(path)?;
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.write_all(req.as_bytes())?;
    let mut reply = String::new();
    stream.read_to_string(&mut reply)?;
    Ok(reply)
}

/// Start following the focused window, under Hyprland only.
pub fn start(app: AppHandle) {
    let Some(path) = socket() else { return };
    std::thread::spawn(move || {
        loop {
            app.state::<Tablet>().sync(&path);
            std::thread::sleep(TICK);
        }
    });
}

/// The window from `j/activewindow`, if it belongs to process `pid`.
pub fn parse_window(json: &str, pid: u32) -> Option<Rect> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    if v["pid"].as_u64()? != u64::from(pid) {
        return None;
    }
    let rect = Rect {
        x: v["at"][0].as_i64()?,
        y: v["at"][1].as_i64()?,
        w: v["size"][0].as_i64()?,
        h: v["size"][1].as_i64()?,
    };
    (rect.w > 0 && rect.h > 0).then_some(rect)
}

/// Wacom tablets in the `Tablets:` section of the text `devices` reply.
pub fn parse_tablets(text: &str) -> Vec<Device> {
    let mut devices = Vec::new();
    let mut name: Option<&str> = None;
    let mut inside = false;
    for line in text.lines() {
        if !line.starts_with([' ', '\t']) && !line.is_empty() {
            inside = line == "Tablets:";
            continue;
        }
        let line = line.trim();
        if !inside {
            continue;
        }
        if line.starts_with("wacom-") {
            name = Some(line);
        } else if let (Some(n), Some(size)) = (name, line.strip_prefix("size: ")) {
            if let Some(size) = parse_size(size) {
                devices.push(Device { name: n.to_string(), size });
            }
            name = None;
        }
    }
    devices
}

fn parse_size(text: &str) -> Option<(f64, f64)> {
    let (w, h) = text.strip_suffix("mm")?.split_once('x')?;
    let size = (w.parse().ok()?, h.parse().ok()?);
    (size.0 > 0.0 && size.1 > 0.0).then_some(size)
}

/// The largest centered part of a `size` surface with the window's aspect ratio,
/// as (position, size) in mm.
pub fn fit(size: (f64, f64), rect: Rect) -> ((f64, f64), (f64, f64)) {
    let ratio = rect.w as f64 / rect.h as f64;
    let (w, h) = if size.0 / size.1 > ratio { (size.1 * ratio, size.1) } else { (size.0, size.0 / ratio) };
    (((size.0 - w) / 2.0, (size.1 - h) / 2.0), (w, h))
}

pub fn map_lua(device: &Device, rect: Rect) -> String {
    let ((ax, ay), (aw, ah)) = fit(device.size, rect);
    format!(
        "hl.device({{name = {:?}, output = \"\", absolute_region_position = true, \
         region_position = {{{}, {}}}, region_size = {{{}, {}}}, \
         active_area_position = {{{ax}, {ay}}}, active_area_size = {{{aw}, {ah}}}}})",
        device.name, rect.x, rect.y, rect.w, rect.h
    )
}

/// Back to the whole screen and the whole surface. Hyprland keeps the previous
/// active area when its size is zero, so the full surface is given instead.
pub fn reset_lua(device: &Device) -> String {
    format!(
        "hl.device({{name = {:?}, output = \"\", absolute_region_position = false, \
         region_position = {{0, 0}}, region_size = {{0, 0}}, \
         active_area_position = {{0, 0}}, active_area_size = {{{}, {}}}}})",
        device.name, device.size.0, device.size.1
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEVICES: &str = "mice:\n\tMouse at 1:\n\t\twacom-fake-mouse\n\nTablets:\n\
        \tTablet Pad at 2 (belongs to 0 -> )\n\tTablet at 3:\n\t\tlibvirtualhid-pen-tablet\n\
        \t\t\tsize: 685.7x385.7mm\n\tTablet at 4:\n\t\twacom-intuos-m-pen\n\t\t\tsize: 216x135mm\n\
        \tTablet Tool at 5\n\n\nTouch:\n\tTouch Device at 6:\n\t\twacom-touch\n\t\t\tsize: 1x1mm\n";

    fn pen() -> Device {
        Device { name: "wacom-intuos-m-pen".to_string(), size: (216.0, 135.0) }
    }

    #[test]
    fn finds_only_wacom_tablets() {
        assert_eq!(parse_tablets(DEVICES), vec![pen()]);
        assert_eq!(parse_tablets("Tablets:\n\tTablet at 4:\n\t\twacom-x\n\t\t\tsize: bad\n"), vec![]);
    }

    #[test]
    fn reads_the_window_of_this_process() {
        let json = r#"{"pid": 42, "at": [1287, 60], "size": [1251, 1358]}"#;
        assert_eq!(parse_window(json, 42), Some(Rect { x: 1287, y: 60, w: 1251, h: 1358 }));
        assert_eq!(parse_window(json, 7), None);
        assert_eq!(parse_window("{}", 42), None);
        assert_eq!(parse_window("Invalid", 42), None);
    }

    #[test]
    fn fits_the_window_aspect_ratio() {
        let tall = Rect { x: 0, y: 0, w: 100, h: 200 };
        assert_eq!(fit((216.0, 135.0), tall), ((74.25, 0.0), (67.5, 135.0)));
        let wide = Rect { x: 0, y: 0, w: 400, h: 100 };
        assert_eq!(fit((216.0, 135.0), wide), ((0.0, 40.5), (216.0, 54.0)));
    }

    #[test]
    fn builds_lua() {
        let rect = Rect { x: 10, y: 20, w: 100, h: 200 };
        assert_eq!(
            map_lua(&pen(), rect),
            "hl.device({name = \"wacom-intuos-m-pen\", output = \"\", absolute_region_position = true, \
             region_position = {10, 20}, region_size = {100, 200}, \
             active_area_position = {74.25, 0}, active_area_size = {67.5, 135}})"
        );
        assert_eq!(
            reset_lua(&pen()),
            "hl.device({name = \"wacom-intuos-m-pen\", output = \"\", absolute_region_position = false, \
             region_position = {0, 0}, region_size = {0, 0}, \
             active_area_position = {0, 0}, active_area_size = {216, 135}})"
        );
    }
}
