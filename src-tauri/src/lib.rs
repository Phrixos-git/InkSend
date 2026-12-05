mod assets;
mod clipboard;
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

#[tauri::command]
fn save_asset(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("画像のデータがありません".to_string());
    };
    let ext = request
        .headers()
        .get("x-ext")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    assets::save(&data_dir(&app)?, bytes, ext)
}

#[tauri::command]
fn read_asset(app: tauri::AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    let bytes = assets::read(&data_dir(&app)?, &name)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn copy_png(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("画像のデータがありません".to_string());
    };
    clipboard::copy_png(bytes)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            quarantine_state,
            save_asset,
            read_asset,
            copy_png
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
