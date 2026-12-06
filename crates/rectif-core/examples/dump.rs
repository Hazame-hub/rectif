// Sortie JSON d'un scan + rendus de pages : sert aux tests de l'UI hors Tauri.
use rectif_core::*;
use std::path::PathBuf;
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let files = list_pdfs(&PathBuf::from(&a[0]));
    let rules = load_rules_csv(&PathBuf::from(&a[1])).unwrap();
    let scan = scan(&files, &rules, &[]);
    let mut pages = serde_json::Map::new();
    for f in &files {
        let n = render_page(f, 1, 130.0).unwrap().nb_pages;
        for p in 1..=n {
            pages.insert(format!("{}#{}", f.display(), p), serde_json::to_value(render_page(f, p, 130.0).unwrap()).unwrap());
        }
    }
    let files: Vec<String> = files.iter().map(|f| f.display().to_string()).collect();
    println!("{}", serde_json::json!({ "files": files, "scan": scan, "pages": pages }));
}
