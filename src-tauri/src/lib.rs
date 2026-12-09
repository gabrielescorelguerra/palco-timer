//! Casca nativa do Palco Timer.
//!
//! Toda a lógica do app (cultos, temas, timer, controle remoto) fica em JavaScript, em `src/`.
//! Esta parte só faz o que a página não pode: gravar arquivos na pasta do usuário, abrir os
//! diálogos de arquivo e garantir uma única instância. A página nunca informa caminhos: ela
//! pede arquivos por NOME dentro da pasta de dados, ou escolhe um arquivo pelo diálogo.

use base64::{engine::general_purpose::STANDARD, Engine};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const MAX_IMAGE_BYTES: u64 = 15 * 1024 * 1024;
const IMAGE_EXTS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "gif", "svg"];

type Res<T> = Result<T, String>;

/// Pasta de dados fixa (a mesma de versões anteriores do app, feitas com Electron):
/// `%APPDATA%/palco-timer`, `~/Library/Application Support/palco-timer` ou `~/.config/palco-timer`.
fn data_dir(app: &AppHandle) -> Res<PathBuf> {
    let base = app.path().config_dir().map_err(|e| e.to_string())?;
    let dir = base.join("palco-timer");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Nome simples de arquivo: sem pastas, sem "..", sem caracteres estranhos.
fn plain_name(name: &str) -> Res<&str> {
    let ok = !name.is_empty()
        && name.len() <= 80
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_');
    if ok { Ok(name) } else { Err("nome de arquivo inválido".into()) }
}

fn ext_of(path: &Path) -> Option<String> {
    path.extension().map(|e| e.to_string_lossy().to_lowercase())
}

fn write_atomic(file: &Path, bytes: &[u8]) -> Res<()> {
    let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, file).map_err(|e| e.to_string())
}

fn media_dir(app: &AppHandle) -> Res<PathBuf> {
    let dir = data_dir(app)?.join("media");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

// ---------- arquivos de dados (palco-data.json, remote.json, timer-window.json) ----------

#[tauri::command]
fn read_data(app: AppHandle, name: String) -> Res<Option<String>> {
    let file = data_dir(&app)?.join(plain_name(&name)?);
    match fs::read_to_string(&file) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn write_data(app: AppHandle, name: String, text: String) -> Res<()> {
    let file = data_dir(&app)?.join(plain_name(&name)?);
    write_atomic(&file, text.as_bytes())
}

/// Copia `from` para `to` (cópia de segurança antes da primeira gravação da sessão).
#[tauri::command]
fn copy_data(app: AppHandle, from: String, to: String) -> Res<()> {
    let dir = data_dir(&app)?;
    let src = dir.join(plain_name(&from)?);
    if !src.exists() { return Ok(()); }
    fs::copy(&src, dir.join(plain_name(&to)?)).map(|_| ()).map_err(|e| e.to_string())
}

/// Guarda um arquivo ilegível com outro nome, em vez de sobrescrevê-lo.
#[tauri::command]
fn rename_data(app: AppHandle, from: String, to: String) -> Res<()> {
    let dir = data_dir(&app)?;
    fs::rename(dir.join(plain_name(&from)?), dir.join(plain_name(&to)?)).map_err(|e| e.to_string())
}

// ---------- imagens ----------

/// Abre o diálogo de imagem e copia a escolhida para a pasta de mídia.
/// Devolve o caminho da cópia, ou `None` se o usuário cancelou.
#[tauri::command]
async fn pick_image(app: AppHandle, name: String) -> Res<Option<String>> {
    let picked = app
        .dialog()
        .file()
        .set_title("Escolher imagem")
        .add_filter("Imagens", &IMAGE_EXTS)
        .blocking_pick_file();
    let Some(picked) = picked else { return Ok(None) };
    let src = picked.into_path().map_err(|e| e.to_string())?;
    let ext = ext_of(&src).filter(|e| IMAGE_EXTS.contains(&e.as_str())).ok_or("Formato de imagem não suportado")?;
    let size = fs::metadata(&src).map_err(|e| e.to_string())?.len();
    if size > MAX_IMAGE_BYTES { return Err("Imagem muito grande (máximo 15 MB)".into()); }
    let dest = media_dir(&app)?.join(format!("{}.{}", plain_name(&name)?, ext));
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    Ok(Some(dest.to_string_lossy().into_owned()))
}

/// Lê uma imagem da pasta de mídia (para embutir num tema exportado). Fora dela, recusa.
#[tauri::command]
fn read_media(app: AppHandle, path: String) -> Res<String> {
    let media = media_dir(&app)?.canonicalize().map_err(|e| e.to_string())?;
    let file = PathBuf::from(&path).canonicalize().map_err(|e| e.to_string())?;
    if !file.starts_with(&media) { return Err("fora da pasta de mídia".into()); }
    let size = fs::metadata(&file).map_err(|e| e.to_string())?.len();
    if size > MAX_IMAGE_BYTES { return Err("Imagem muito grande".into()); }
    Ok(STANDARD.encode(fs::read(&file).map_err(|e| e.to_string())?))
}

/// Grava uma imagem recebida (base64) na pasta de mídia e devolve o caminho.
#[tauri::command]
fn write_media(app: AppHandle, name: String, ext: String, base64: String) -> Res<String> {
    if !IMAGE_EXTS.contains(&ext.as_str()) { return Err("Formato de imagem não suportado".into()); }
    let bytes = STANDARD.decode(base64.as_bytes()).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES { return Err("Imagem muito grande".into()); }
    let dest = media_dir(&app)?.join(format!("{}.{}", plain_name(&name)?, ext));
    write_atomic(&dest, &bytes)?;
    Ok(dest.to_string_lossy().into_owned())
}

// ---------- importar / exportar cultos e temas ----------

/// Diálogo "Abrir": devolve o conteúdo do arquivo escolhido (texto), ou `None` se cancelou.
#[tauri::command]
async fn open_text(app: AppHandle, title: String) -> Res<Option<String>> {
    let picked = app.dialog().file().set_title(title).add_filter("Palco Timer", &["json"]).blocking_pick_file();
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 60 * 1024 * 1024 {
        return Err("O arquivo é grande demais.".into());
    }
    fs::read_to_string(&path).map(Some).map_err(|_| "O arquivo não pôde ser lido como JSON.".to_string())
}

/// Diálogo "Salvar como": grava `text` no arquivo escolhido. `false` se o usuário cancelou.
#[tauri::command]
async fn save_text(app: AppHandle, title: String, default_name: String, text: String) -> Res<bool> {
    let picked = app
        .dialog()
        .file()
        .set_title(title)
        .set_file_name(default_name)
        .add_filter("Palco Timer", &["json"])
        .blocking_save_file();
    let Some(picked) = picked else { return Ok(false) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("Não foi possível salvar o arquivo: {e}"))?;
    Ok(true)
}

pub fn run() {
    tauri::Builder::default()
        // uma segunda abertura só traz a janela existente para a frente
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_data, write_data, copy_data, rename_data, pick_image, read_media, write_media, open_text, save_text
        ])
        // fechar a janela de controle encerra o app (e, com ele, o timer do palco)
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if window.label() == "main" {
                    window.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Palco Timer");
}
