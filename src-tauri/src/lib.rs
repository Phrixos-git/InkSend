mod assets;
mod clipboard;
mod llm;
mod ocr;
mod pad;
mod sarashina;
mod secrets;
mod storage;
mod tablet;

use ocr::Ocr;
use pad::Pad;
use tablet::Tablet;
use secrets::{SarashinaKey, Secrets};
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

/// Save an API key, treating an empty one as removal.
/// Returns where it ended up: `"keyring"` or `"memory"`.
#[tauri::command]
fn set_api_key(
    secrets: tauri::State<'_, Secrets>,
    server_id: String,
    key: String,
) -> Result<String, String> {
    if key.is_empty() {
        secrets.delete(&server_id)?;
        return Ok("keyring".to_string());
    }
    secrets.set(&server_id, &key).map(str::to_string)
}

#[tauri::command]
fn delete_api_key(secrets: tauri::State<'_, Secrets>, server_id: String) -> Result<(), String> {
    secrets.delete(&server_id)
}

#[tauri::command]
fn has_api_key(secrets: tauri::State<'_, Secrets>, server_id: String) -> bool {
    secrets.has(&server_id)
}

#[tauri::command]
fn set_sarashina_key(
    keyring: tauri::State<'_, SarashinaKey>,
    key: String,
) -> Result<&'static str, String> {
    keyring.set(&key)
}

#[tauri::command]
fn sarashina_key_status(keyring: tauri::State<'_, SarashinaKey>) -> &'static str {
    keyring.status()
}

#[tauri::command]
fn delete_sarashina_key(keyring: tauri::State<'_, SarashinaKey>) -> Result<(), String> {
    keyring.delete()
}

#[tauri::command]
async fn test_sarashina(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("画像のデータがありません".into());
    };
    sarashina::recognize(app.state::<SarashinaKey>().get(), bytes).await
}

#[tauri::command]
async fn ocr_sarashina(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("画像のデータがありません".into());
    };
    let png = bytes.clone();
    let handle = app.clone();
    app.state::<Ocr>()
        .run(async move { sarashina::recognize(handle.state::<SarashinaKey>().get(), &png).await })
        .await
}

/// Send `body` to the server's chat completions endpoint with its stored key.
#[tauri::command]
async fn llm_chat(
    secrets: tauri::State<'_, Secrets>,
    server_id: String,
    url: String,
    body: String,
) -> Result<String, String> {
    let key = secrets.get(&server_id);
    llm::chat(&url, key, body).await
}

/// `llm_chat` run as the cancellable OCR job.
#[tauri::command]
async fn ocr_llm(
    secrets: tauri::State<'_, Secrets>,
    ocr: tauri::State<'_, Ocr>,
    server_id: String,
    url: String,
    body: String,
) -> Result<String, String> {
    let key = secrets.get(&server_id);
    ocr.run(async move { llm::chat(&url, key, body).await }).await
}

#[tauri::command]
fn cancel_ocr(ocr: tauri::State<'_, Ocr>) {
    ocr.cancel();
}

#[tauri::command]
fn copy_text(text: String) -> Result<(), String> {
    clipboard::copy_text(&text)
}

#[tauri::command]
fn pad_status(pad: tauri::State<'_, Pad>) -> pad::Status {
    pad.status()
}

/// Turn the tablet-to-window mapping on or off (Hyprland only).
#[tauri::command]
fn fit_tablet(tablet: tauri::State<'_, Tablet>, on: bool) {
    tablet.set_on(on);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(Secrets::default())
        .manage(SarashinaKey::default())
        .manage(Ocr::default())
        .manage(Pad::default())
        .manage(Tablet::default())
        .setup(|app| {
            pad::start(app.handle().clone());
            tablet::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            quarantine_state,
            save_asset,
            read_asset,
            copy_png,
            set_api_key,
            delete_api_key,
            has_api_key,
            set_sarashina_key,
            sarashina_key_status,
            delete_sarashina_key,
            test_sarashina,
            ocr_sarashina,
            llm_chat,
            ocr_llm,
            cancel_ocr,
            copy_text,
            pad_status,
            fit_tablet
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<Ocr>().cancel();
                let tablet = app.state::<Tablet>();
                tablet.set_on(false);
                tablet.reset();
            }
        });
}
