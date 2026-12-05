mod storage;

use std::path::PathBuf;
use tauri::Manager;

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
fn load_state(app: tauri::AppHandle) -> Result<Option<String>, String> {
    storage::load(&data_dir(&app)?)
}

#[tauri::command]
fn save_state(app: tauri::AppHandle, json: String) -> Result<(), String> {
    storage::save(&data_dir(&app)?, &json)
}

#[tauri::command]
fn quarantine_state(app: tauri::AppHandle) -> Result<(), String> {
    storage::quarantine(&data_dir(&app)?)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![load_state, save_state, quarantine_state])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
