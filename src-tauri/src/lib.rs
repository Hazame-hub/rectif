use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rectif_core::{ApplyOptions, ApplyReport, Occurrence, PagePreview, Rule, ScanResult, Zone};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
struct Progress {
    etape: &'static str,
    fait: usize,
    total: usize,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Développe une liste de fichiers/dossiers en liste de PDF.
#[tauri::command]
fn list_pdfs(paths: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = paths
        .iter()
        .flat_map(|p| rectif_core::list_pdfs(Path::new(p)))
        .map(|p| p.display().to_string())
        .collect();
    out.sort();
    out.dedup();
    out
}

#[tauri::command]
fn load_rules_csv(path: String) -> Result<Vec<Rule>, String> {
    rectif_core::load_rules_csv(Path::new(&path)).map_err(err)
}

#[tauri::command]
fn save_rules_csv(path: String, rules: Vec<Rule>) -> Result<(), String> {
    let mut s = String::from("ancien;nouveau\n");
    for r in rules {
        s.push_str(&format!("{};{}\n", r.ancien.replace(';', ","), r.nouveau.replace(';', ",")));
    }
    std::fs::write(path, s).map_err(err)
}

/// Émet la progression au plus toutes les ~80 ms pour ne pas saturer l'IPC.
fn emitter(app: AppHandle, etape: &'static str) -> impl Fn(usize, usize) + Sync {
    let last = Mutex::new(Instant::now() - Duration::from_secs(1));
    move |fait, total| {
        let mut l = last.lock().unwrap();
        if fait == total || l.elapsed() > Duration::from_millis(80) {
            *l = Instant::now();
            let _ = app.emit("progress", Progress { etape, fait, total });
        }
    }
}

#[tauri::command]
async fn scan(app: AppHandle, files: Vec<String>, rules: Vec<Rule>, zones: Vec<Zone>) -> Result<ScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let files: Vec<PathBuf> = files.into_iter().map(PathBuf::from).collect();
        let progress = emitter(app, "analyse");
        rectif_core::scan_with_progress(&files, &rules, &zones, &progress)
    })
    .await
    .map_err(err)
}

#[tauri::command]
async fn render_page(file: String, page: u32, dpi: f32) -> Result<PagePreview, String> {
    tauri::async_runtime::spawn_blocking(move || rectif_core::render_page(Path::new(&file), page, dpi))
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
async fn apply(
    app: AppHandle,
    selected: Vec<Occurrence>,
    out_dir: String,
    base_dir: Option<String>,
    options: ApplyOptions,
) -> Result<ApplyReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let progress = emitter(app, "ecriture");
        rectif_core::apply_with(&selected, Path::new(&out_dir), base_dir.as_deref().map(Path::new), &options, &progress)
    })
    .await
    .map_err(err)?
    .map_err(err)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![list_pdfs, load_rules_csv, save_rules_csv, scan, render_page, apply])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Rectif");
}
