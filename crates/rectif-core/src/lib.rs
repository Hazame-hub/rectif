//! rectif-core : remplacement en masse d'un texte (ex. raison sociale) dans des factures PDF.
//!
//! Étapes :
//! 1. [`scan`] parcourt les PDF et liste chaque occurrence des règles, avec sa position,
//!    sa police, sa taille, et si elle tombe dans une des zones choisies.
//! 2. L'utilisateur coche / décoche les occurrences (l'UI pré-coche celles dans les zones).
//! 3. [`apply`] supprime réellement l'ancien texte (redaction PDF) et réécrit le nouveau
//!    au même endroit, puis relit le fichier produit pour vérifier. Les originaux ne sont
//!    jamais modifiés.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use mupdf::pdf::{PdfDocument, PdfRedactImageMethod, PdfRedactLineArtMethod, PdfRedactOptions};
use mupdf::shape::{PdfColor, Shape, TextOptions};
use mupdf::{Colorspace, Font, ImageFormat, Matrix, Point, Rect, TextPageFlags};
use mupdf::text_page::TextBlockType;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

#[derive(Debug, thiserror::Error)]
pub enum RectifError {
    #[error("PDF : {0}")]
    Pdf(#[from] mupdf::Error),
    #[error("E/S : {0}")]
    Io(#[from] std::io::Error),
    #[error("CSV : {0}")]
    Csv(#[from] csv::Error),
    #[error("{0}")]
    Autre(String),
}
pub type Result<T> = std::result::Result<T, RectifError>;

/// Une règle de remplacement : `ancien` -> `nouveau`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    pub ancien: String,
    pub nouveau: String,
}

/// Rectangle en points PDF (origine en haut à gauche, comme le rendu).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct BBox {
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
}

impl BBox {
    fn from_rect(r: Rect) -> Self {
        Self { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }
    }
    fn to_rect(self) -> Rect {
        Rect::new(self.x0, self.y0, self.x1, self.y1)
    }
    fn union(self, o: BBox) -> BBox {
        BBox { x0: self.x0.min(o.x0), y0: self.y0.min(o.y0), x1: self.x1.max(o.x1), y1: self.y1.max(o.y1) }
    }
    fn center_in(&self, z: &BBox) -> bool {
        let cx = (self.x0 + self.x1) / 2.0;
        let cy = (self.y0 + self.y1) / 2.0;
        cx >= z.x0.min(z.x1) && cx <= z.x0.max(z.x1) && cy >= z.y0.min(z.y1) && cy <= z.y0.max(z.y1)
    }
}

/// Zone de remplacement, dessinée sur l'aperçu.
/// `page` = None : s'applique à toutes les pages (cas des en-têtes répétés sur chaque folio).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Zone {
    pub page: Option<u32>,
    pub rect: BBox,
    #[serde(default)]
    pub label: Option<String>,
}

/// Une occurrence trouvée.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Occurrence {
    pub id: String,
    pub fichier: String,
    /// page, à partir de 1
    pub page: u32,
    pub trouve: String,
    pub regle: usize,
    pub nouveau: String,
    /// ligne de texte complète, pour le contexte dans l'UI
    pub contexte: String,
    pub rect: BBox,
    pub origine: [f32; 2],
    pub taille: f32,
    pub police: String,
    pub gras: bool,
    pub couleur: u32,
    /// vrai si l'occurrence tombe dans une zone (ou s'il n'y a aucune zone)
    pub dans_zone: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScanResult {
    pub occurrences: Vec<Occurrence>,
    pub fichiers_sans_occurrence: Vec<String>,
    pub erreurs: Vec<LigneRapport>,
    pub nb_fichiers: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LigneRapport {
    pub fichier: String,
    pub page: String,
    pub ancien: String,
    pub nouveau: String,
    pub statut: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ApplyReport {
    pub lignes: Vec<LigneRapport>,
    pub fichiers_ecrits: Vec<String>,
    pub nb_remplacements: usize,
    pub nb_erreurs: usize,
    #[serde(default)]
    pub nb_copies: usize,
    pub rapport_csv: String,
}

// ---------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------

/// Liste récursive des PDF d'un dossier (ou le fichier lui-même).
pub fn list_pdfs(path: &Path) -> Vec<PathBuf> {
    if path.is_file() {
        return vec![path.to_path_buf()];
    }
    let mut v: Vec<PathBuf> = walkdir::WalkDir::new(path)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| e.into_path())
        .filter(|p| p.extension().map(|x| x.eq_ignore_ascii_case("pdf")).unwrap_or(false))
        .collect();
    v.sort();
    v
}

/// Charge des règles depuis un CSV `ancien;nouveau` (en-tête optionnel).
pub fn load_rules_csv(path: &Path) -> Result<Vec<Rule>> {
    let mut rdr = csv::ReaderBuilder::new().delimiter(b';').has_headers(false).flexible(true).from_path(path)?;
    let mut rules = vec![];
    for rec in rdr.records() {
        let rec = rec?;
        let a = rec.get(0).unwrap_or("").trim().trim_start_matches('\u{feff}').to_string();
        let n = rec.get(1).unwrap_or("").trim().to_string();
        if a.is_empty() || a.eq_ignore_ascii_case("ancien") {
            continue;
        }
        rules.push(Rule { ancien: a, nouveau: n });
    }
    Ok(rules)
}

/// Motif : mots entiers, espaces multiples tolérés, insensible à la casse.
fn pattern(ancien: &str) -> Regex {
    let parts: Vec<String> = ancien.split_whitespace().map(regex::escape).collect();
    // pas de look-around en Rust : on encadre par (^|\W) ... (\W|$) via groupes non capturants
    let core = parts.join(r"\s+");
    RegexBuilder::new(&format!(r"(?:^|[^\w])(?P<m>{core})(?:[^\w]|$)"))
        .case_insensitive(true)
        .build()
        .expect("motif valide")
}

/// Toutes les correspondances (positions en octets du groupe `m`), y compris contiguës.
fn find_all(re: &Regex, text: &str) -> Vec<(usize, usize)> {
    let mut out = vec![];
    let mut start = 0;
    while start <= text.len() {
        let Some(c) = re.captures_at(text, start) else { break };
        let m = c.name("m").unwrap();
        out.push((m.start(), m.end()));
        // reprendre juste après la correspondance (le séparateur final peut servir au suivant)
        start = m.end();
        if start >= text.len() {
            break;
        }
    }
    out
}

fn base14_for(font_name: &str, bold: bool, mono: bool, serif: bool) -> &'static str {
    let n = font_name.to_lowercase();
    let bold = bold || n.contains("bold");
    let mono = mono || n.contains("courier") || n.contains("mono") || n.contains("consol");
    let serif = !n.contains("sans") && (serif || n.contains("times") || n.contains("georgia") || n.contains("garamond"));
    match (mono, serif, bold) {
        (true, _, false) => "cour",
        (true, _, true) => "cobo",
        (false, true, false) => "tiro",
        (false, true, true) => "tibo",
        (false, false, true) => "hebo",
        _ => "helv",
    }
}

fn base14_fullname(alias: &str) -> &'static str {
    match alias {
        "cour" => "Courier",
        "cobo" => "Courier-Bold",
        "tiro" => "Times-Roman",
        "tibo" => "Times-Bold",
        "hebo" => "Helvetica-Bold",
        _ => "Helvetica",
    }
}

fn text_width(font: &Font, text: &str, size: f32) -> f32 {
    text.chars()
        .map(|c| font.encode_character(c as i32).and_then(|g| font.advance_glyph(g)).unwrap_or(0.5))
        .sum::<f32>()
        * size
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

/// Rappel de progression : (fichiers traités, total). Appelé depuis plusieurs threads.
pub type ProgressFn<'a> = &'a (dyn Fn(usize, usize) + Sync);

/// Scanne un ensemble de fichiers.
pub fn scan(files: &[PathBuf], rules: &[Rule], zones: &[Zone]) -> ScanResult {
    scan_with_progress(files, rules, zones, &|_, _| {})
}

/// Scanne en parallèle (un fichier par cœur), en conservant l'ordre des fichiers.
pub fn scan_with_progress(files: &[PathBuf], rules: &[Rule], zones: &[Zone], progress: ProgressFn) -> ScanResult {
    use rayon::prelude::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let total = files.len();
    let done = AtomicUsize::new(0);
    let results: Vec<(String, Result<Vec<Occurrence>>)> = files
        .par_iter()
        .map(|f| {
            let r = scan_file(f, rules, zones);
            progress(done.fetch_add(1, Ordering::Relaxed) + 1, total);
            (f.display().to_string(), r)
        })
        .collect();
    let mut res = ScanResult { nb_fichiers: total, ..Default::default() };
    for (f, r) in results {
        match r {
            Ok(occ) if occ.is_empty() => res.fichiers_sans_occurrence.push(f),
            Ok(mut occ) => res.occurrences.append(&mut occ),
            Err(e) => res.erreurs.push(LigneRapport {
                fichier: f,
                page: String::new(),
                ancien: String::new(),
                nouveau: String::new(),
                statut: format!("ERREUR: {e}"),
            }),
        }
    }
    res
}

/// Scanne un fichier.
pub fn scan_file(file: &Path, rules: &[Rule], zones: &[Zone]) -> Result<Vec<Occurrence>> {
    // les règles les plus longues d'abord
    let mut order: Vec<usize> = (0..rules.len()).filter(|&i| !rules[i].ancien.trim().is_empty()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(rules[i].ancien.len()));
    let pats: Vec<(usize, Regex)> = order.iter().map(|&i| (i, pattern(&rules[i].ancien))).collect();

    let doc = PdfDocument::open(file.to_str().ok_or_else(|| RectifError::Autre("chemin non UTF-8".into()))?)?;
    let n = doc.page_count()?;
    let mut out = vec![];
    for p in 0..n {
        let page = doc.load_page(p)?;
        let tp = page.to_text_page(TextPageFlags::empty())?;
        let mut idx = 0;
        for block in tp.blocks() {
            if block.r#type() != TextBlockType::Text {
                continue;
            }
            for line in block.lines() {
                // texte de la ligne + correspondance octet -> caractère
                let chars: Vec<_> = line.chars().collect();
                let mut text = String::new();
                let mut byte_to_char = BTreeMap::new();
                for (ci, ch) in chars.iter().enumerate() {
                    byte_to_char.insert(text.len(), ci);
                    text.push(ch.char().unwrap_or('\u{fffd}'));
                }
                byte_to_char.insert(text.len(), chars.len());
                let mut taken = vec![false; chars.len()];

                for (ri, re) in &pats {
                    for (bs, be) in find_all(re, &text) {
                        let (cs, ce) = (byte_to_char[&bs], byte_to_char[&be]);
                        if cs >= ce || taken[cs..ce].iter().any(|t| *t) {
                            continue;
                        }
                        taken[cs..ce].iter_mut().for_each(|t| *t = true);
                        let first = &chars[cs];
                        let mut bb = BBox::from_rect(quad_rect(first.quad()));
                        for c in &chars[cs..ce] {
                            bb = bb.union(BBox::from_rect(quad_rect(c.quad())));
                        }
                        let (police, gras, mono, serif) = match first.font() {
                            Some(f) => (f.name().to_string(), f.is_bold(), f.is_monospaced(), f.is_serif()),
                            None => ("Helvetica".into(), false, false, false),
                        };
                        let _ = (mono, serif);
                        let dans_zone = zones.is_empty()
                            || zones.iter().any(|z| z.page.map(|zp| zp == p as u32 + 1).unwrap_or(true) && bb.center_in(&z.rect));
                        let o = first.origin();
                        out.push(Occurrence {
                            id: format!("{}#{}#{}", file.display(), p + 1, idx),
                            fichier: file.display().to_string(),
                            page: p as u32 + 1,
                            trouve: text[bs..be].to_string(),
                            regle: *ri,
                            nouveau: rules[*ri].nouveau.clone(),
                            contexte: text.replace('\u{fffd}', "").trim().to_string(),
                            rect: bb,
                            origine: [o.x, o.y],
                            taille: first.size(),
                            police,
                            gras,
                            couleur: first.argb() & 0x00ff_ffff,
                            dans_zone,
                        });
                        idx += 1;
                    }
                }
            }
        }
    }
    Ok(out)
}

fn quad_rect(q: mupdf::Quad) -> Rect {
    let xs = [q.ul.x, q.ur.x, q.ll.x, q.lr.x];
    let ys = [q.ul.y, q.ur.y, q.ll.y, q.lr.y];
    Rect::new(
        xs.iter().cloned().fold(f32::MAX, f32::min),
        ys.iter().cloned().fold(f32::MAX, f32::min),
        xs.iter().cloned().fold(f32::MIN, f32::max),
        ys.iter().cloned().fold(f32::MIN, f32::max),
    )
}

// ---------------------------------------------------------------------------
// Application
// ---------------------------------------------------------------------------

/// Options d'application.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ApplyOptions {
    /// Tout le lot : les fichiers qui n'ont aucune occurrence sélectionnée sont copiés tels quels
    /// dans la sortie, pour obtenir un lot complet. Vide = seules les factures modifiées sont écrites.
    #[serde(default)]
    pub copier_non_modifiees: Vec<String>,
}

/// Applique les occurrences sélectionnées. Écrit les PDF corrigés et `rapport.csv` dans `out_dir`.
/// `base_dir` (optionnel) sert à reproduire l'arborescence d'origine dans `out_dir`.
pub fn apply(selected: &[Occurrence], out_dir: &Path, base_dir: Option<&Path>) -> Result<ApplyReport> {
    apply_with(selected, out_dir, base_dir, &ApplyOptions::default(), &|_, _| {})
}

enum Resultat {
    Modifie { dst: String, n: usize, lignes: Vec<LigneRapport>, verif: Option<String> },
    Copie { dst: String },
    Erreur(String),
}

/// Version complète : parallèle (un fichier par cœur), avec progression et copie optionnelle du reste du lot.
pub fn apply_with(
    selected: &[Occurrence],
    out_dir: &Path,
    base_dir: Option<&Path>,
    opts: &ApplyOptions,
    progress: ProgressFn,
) -> Result<ApplyReport> {
    use rayon::prelude::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    std::fs::create_dir_all(out_dir)?;
    let out_canon = out_dir.canonicalize()?;

    // regrouper par fichier puis par page
    let mut by_file: BTreeMap<&str, BTreeMap<u32, Vec<&Occurrence>>> = BTreeMap::new();
    for o in selected {
        by_file.entry(&o.fichier).or_default().entry(o.page).or_default().push(o);
    }
    let a_copier: Vec<&str> = opts
        .copier_non_modifiees
        .iter()
        .map(|s| s.as_str())
        .filter(|f| !by_file.contains_key(f))
        .collect();

    // garde-fou : ne jamais écrire par-dessus un original
    let dest = |src: &Path| -> PathBuf {
        let rel = base_dir
            .and_then(|b| src.strip_prefix(b).ok())
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| PathBuf::from(src.file_name().unwrap_or_default()));
        out_dir.join(rel)
    };
    for f in by_file.keys().copied().chain(a_copier.iter().copied()) {
        if let Some(parent) = Path::new(f).parent().and_then(|p| p.canonicalize().ok()) {
            if parent == out_canon {
                return Err(RectifError::Autre("Le dossier de sortie doit être différent de celui des originaux.".into()));
            }
        }
    }

    let total = by_file.len() + a_copier.len();
    let done = AtomicUsize::new(0);
    let tick = || progress(done.fetch_add(1, Ordering::Relaxed) + 1, total);

    let jobs: Vec<(&str, Option<&BTreeMap<u32, Vec<&Occurrence>>>)> = by_file
        .iter()
        .map(|(f, p)| (*f, Some(p)))
        .chain(a_copier.iter().map(|f| (*f, None)))
        .collect();

    let resultats: Vec<(String, Resultat)> = jobs
        .par_iter()
        .map(|(fichier, pages)| {
            let src = Path::new(fichier);
            let dst = dest(src);
            let r = match pages {
                Some(pages) => match apply_file(src, &dst, pages) {
                    Ok(n) => {
                        let lignes = pages
                            .values()
                            .flatten()
                            .map(|o| LigneRapport {
                                fichier: fichier.to_string(),
                                page: o.page.to_string(),
                                ancien: o.trouve.clone(),
                                nouveau: o.nouveau.clone(),
                                statut: "modifie".into(),
                            })
                            .collect();
                        Resultat::Modifie { dst: dst.display().to_string(), n, lignes, verif: verify(&dst, pages).err() }
                    }
                    Err(e) => Resultat::Erreur(e.to_string()),
                },
                None => {
                    let r = dst.parent().map(std::fs::create_dir_all).transpose().and_then(|_| std::fs::copy(src, &dst));
                    match r {
                        Ok(_) => Resultat::Copie { dst: dst.display().to_string() },
                        Err(e) => Resultat::Erreur(e.to_string()),
                    }
                }
            };
            tick();
            (fichier.to_string(), r)
        })
        .collect();

    let mut report = ApplyReport::default();
    let ligne = |fichier: String, statut: String| LigneRapport {
        fichier,
        page: String::new(),
        ancien: String::new(),
        nouveau: String::new(),
        statut,
    };
    for (fichier, r) in resultats {
        match r {
            Resultat::Modifie { dst, n, mut lignes, verif } => {
                report.nb_remplacements += n;
                report.lignes.append(&mut lignes);
                if let Some(msg) = verif {
                    report.nb_erreurs += 1;
                    report.lignes.push(ligne(dst.clone(), format!("ERREUR_verification: {msg}")));
                }
                report.fichiers_ecrits.push(dst);
            }
            Resultat::Copie { dst } => {
                report.nb_copies += 1;
                report.lignes.push(ligne(fichier, "copie_sans_modification".into()));
                report.fichiers_ecrits.push(dst);
            }
            Resultat::Erreur(e) => {
                report.nb_erreurs += 1;
                report.lignes.push(ligne(fichier, format!("ERREUR: {e}")));
            }
        }
    }

    let csv_path = out_dir.join("rapport.csv");
    write_report(&csv_path, &report.lignes)?;
    report.rapport_csv = csv_path.display().to_string();
    Ok(report)
}


/// Un caractère de la page d'origine (avant modification).
#[derive(Clone)]
struct Ch {
    c: char,
    bb: BBox,
    origine: [f32; 2],
    taille: f32,
}

/// Une réécriture : un segment de ligne, depuis la première occurrence jusqu'à la fin du segment.
/// Réécrire toute la fin du segment (et pas seulement le mot) évite que le nouveau texte, s'il est
/// plus long, ne chevauche la suite de la ligne (ex. « SOLVAY » -> « SYENSQO » devant « FRANCE »).
struct Reecriture<'a> {
    rect: BBox,
    origine: [f32; 2],
    texte: String,
    largeur_dispo: f32,
    modele: &'a Occurrence,
    n: usize,
}

fn chars_de_page(tp: &mupdf::TextPage) -> Vec<Vec<Ch>> {
    let mut lignes = vec![];
    for block in tp.blocks() {
        if block.r#type() != TextBlockType::Text {
            continue;
        }
        for line in block.lines() {
            let v: Vec<Ch> = line
                .chars()
                .map(|ch| {
                    let o = ch.origin();
                    Ch { c: ch.char().unwrap_or(' '), bb: BBox::from_rect(quad_rect(ch.quad())), origine: [o.x, o.y], taille: ch.size() }
                })
                .collect();
            if !v.is_empty() {
                lignes.push(v);
            }
        }
    }
    lignes
}

fn centre_dans(c: &Ch, r: &BBox) -> bool {
    c.bb.center_in(&BBox { x0: r.x0 - 0.5, y0: r.y0 - 0.5, x1: r.x1 + 0.5, y1: r.y1 + 0.5 })
}

/// Prépare les réécritures d'une page à partir des occurrences retenues.
fn planifier<'a>(lignes: &[Vec<Ch>], occs: &[&'a Occurrence], largeur_page: f32) -> Vec<Reecriture<'a>> {
    // occurrence -> (ligne, début, fin) en indices de caractères
    let mut par_ligne: BTreeMap<usize, Vec<(usize, usize, &'a Occurrence)>> = BTreeMap::new();
    for o in occs {
        'recherche: for (li, l) in lignes.iter().enumerate() {
            let idx: Vec<usize> = (0..l.len()).filter(|&i| !l[i].c.is_whitespace() && centre_dans(&l[i], &o.rect)).collect();
            if let (Some(&a), Some(&b)) = (idx.first(), idx.last()) {
                par_ligne.entry(li).or_default().push((a, b + 1, *o));
                break 'recherche;
            }
        }
    }

    let mut out = vec![];
    for (li, mut ms) in par_ligne {
        let l = &lignes[li];
        ms.sort_by_key(|m| m.0);
        let debut = ms[0].0;
        // fin du segment : on s'arrête à un grand blanc (colonne suivante, tabulation)
        let mut fin = ms.last().unwrap().1;
        while fin < l.len() {
            let ecart = l[fin].bb.x0 - l[fin - 1].bb.x1;
            if ecart > l[fin - 1].taille * 1.5 {
                break;
            }
            fin += 1;
        }
        // texte réécrit : occurrences remplacées, le reste recopié
        let mut texte = String::new();
        let mut i = debut;
        let mut k = 0;
        while i < fin {
            if k < ms.len() && ms[k].0 == i {
                texte.push_str(&ms[k].2.nouveau);
                i = ms[k].1;
                k += 1;
            } else {
                texte.push(l[i].c);
                i += 1;
            }
        }
        let texte = texte.trim_end().replace('\u{fffd}', "").to_string();
        let mut rect = l[debut].bb;
        for c in &l[debut..fin] {
            rect = rect.union(c.bb);
        }
        // place disponible : jusqu'au prochain texte sur la même ligne de base, sinon la marge droite
        let y = l[debut].origine[1];
        let suivant = lignes
            .iter()
            .flatten()
            .filter(|c| (c.origine[1] - y).abs() < c.taille * 0.4 && c.bb.x0 > rect.x1 + 0.5 && !c.c.is_whitespace())
            .map(|c| c.bb.x0)
            .fold(f32::MAX, f32::min);
        let limite = if suivant < f32::MAX { suivant - 2.0 } else { largeur_page - 15.0 };
        out.push(Reecriture {
            rect,
            origine: l[debut].origine,
            texte,
            largeur_dispo: (limite - l[debut].bb.x0).max(rect.x1 - rect.x0),
            modele: ms[0].2,
            n: ms.len(),
        });
    }
    out
}

fn apply_file(src: &Path, dst: &Path, pages: &BTreeMap<u32, Vec<&Occurrence>>) -> Result<usize> {
    let mut doc = PdfDocument::open(src.to_str().unwrap())?;
    let mut count = 0;
    for (&pno, occs) in pages {
        let mut page = doc.load_pdf_page(pno as i32 - 1)?;
        let b = page.bounds()?;
        let lignes = chars_de_page(&page.to_text_page(TextPageFlags::empty())?);
        let plan = planifier(&lignes, occs, b.x1 - b.x0);
        if plan.iter().map(|r| r.n).sum::<usize>() != occs.len() {
            return Err(RectifError::Autre(format!("page {pno} : occurrence introuvable dans le texte d'origine")));
        }
        // 1) suppression réelle de l'ancien texte (segment complet), sans toucher images ni traits
        for r in &plan {
            page.add_redact_annotation(r.rect.to_rect())?;
        }
        page.apply_redactions_with_options(PdfRedactOptions {
            black_boxes: false,
            image_method: PdfRedactImageMethod::None,
            line_art: PdfRedactLineArtMethod::None,
            ..PdfRedactOptions::mupdf_default()
        })?;
        // 2) réécriture du segment, même police/taille/couleur ; réduction seulement si ça déborde
        let mut shape = Shape::new(&mut page)?;
        for r in &plan {
            let o = r.modele;
            let alias = base14_for(&o.police, o.gras, false, false);
            let font = Font::new(base14_fullname(alias))?;
            let mut size = o.taille;
            while text_width(&font, &r.texte, size) > r.largeur_dispo && size > o.taille * 0.7 {
                size -= 0.1;
            }
            let c = o.couleur;
            let opts = TextOptions {
                fontsize: size,
                fontname: alias.to_string(),
                color: Some(PdfColor::rgb(((c >> 16) & 255) as f32 / 255.0, ((c >> 8) & 255) as f32 / 255.0, (c & 255) as f32 / 255.0)),
                ..TextOptions::default()
            };
            shape.insert_text(Point::new(r.origine[0], r.origine[1]), &r.texte, &opts)?;
            count += r.n;
        }
        shape.commit(&mut doc, true)?;
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }
    doc.save(dst.to_str().unwrap())?;
    Ok(count)
}

fn verify(dst: &Path, pages: &BTreeMap<u32, Vec<&Occurrence>>) -> std::result::Result<(), String> {
    let doc = PdfDocument::open(dst.to_str().unwrap()).map_err(|e| e.to_string())?;
    for (&pno, occs) in pages {
        let page = doc.load_page(pno as i32 - 1).map_err(|e| e.to_string())?;
        let tp = page.to_text_page(TextPageFlags::empty()).map_err(|e| e.to_string())?;
        for o in occs {
            // texte présent dans le rectangle traité
            let mut s = String::new();
            for block in tp.blocks() {
                for line in block.lines() {
                    for ch in line.chars() {
                        let r = BBox::from_rect(quad_rect(ch.quad()));
                        if r.center_in(&o.rect) {
                            s.push(ch.char().unwrap_or(' '));
                        }
                    }
                }
            }
            if pattern(&o.trouve).is_match(&s) && !pattern(&o.nouveau).is_match(&s) {
                return Err(format!("page {} : « {} » toujours présent", pno, o.trouve));
            }
        }
        // aucun caractère ne doit en chevaucher un autre autour des zones réécrites
        let lignes = chars_de_page(&tp);
        let tous: Vec<&Ch> = lignes.iter().flatten().filter(|c| !c.c.is_whitespace()).collect();
        for o in occs {
            let zone = BBox { x0: o.rect.x0 - 2.0, y0: o.rect.y0, x1: o.rect.x1 + o.taille * 20.0, y1: o.rect.y1 };
            let proches: Vec<&&Ch> = tous.iter().filter(|c| c.bb.center_in(&zone)).collect();
            for (i, a) in proches.iter().enumerate() {
                for b in &proches[i + 1..] {
                    let recouvrement = a.bb.x1.min(b.bb.x1) - a.bb.x0.max(b.bb.x0);
                    let plus_etroit = (a.bb.x1 - a.bb.x0).min(b.bb.x1 - b.bb.x0).max(0.1);
                    let meme_ligne = (a.origine[1] - b.origine[1]).abs() < a.taille * 0.4;
                    if meme_ligne && recouvrement > plus_etroit * 0.4 {
                        return Err(format!("page {} : texte superposé près de « {} » ({}/{})", pno, o.nouveau, a.c, b.c));
                    }
                }
            }
        }
    }
    Ok(())
}

fn write_report(path: &Path, lignes: &[LigneRapport]) -> Result<()> {
    let mut buf = vec![0xEF, 0xBB, 0xBF]; // BOM pour Excel
    {
        let mut w = csv::WriterBuilder::new().delimiter(b';').from_writer(&mut buf);
        w.write_record(["fichier", "page", "ancien", "nouveau", "statut"])?;
        for l in lignes {
            w.write_record([&l.fichier, &l.page, &l.ancien, &l.nouveau, &l.statut])?;
        }
        w.flush()?;
    }
    std::fs::write(path, buf)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Aperçu
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PagePreview {
    /// PNG encodé en base64
    pub png_base64: String,
    /// taille de la page en points PDF
    pub largeur: f32,
    pub hauteur: f32,
    pub nb_pages: u32,
}

/// Rendu d'une page en PNG (pour dessiner les zones dans l'UI).
pub fn render_page(file: &Path, page: u32, dpi: f32) -> Result<PagePreview> {
    use base64::Engine;
    let doc = PdfDocument::open(file.to_str().unwrap())?;
    let nb = doc.page_count()? as u32;
    let p = doc.load_page((page.max(1).min(nb) - 1) as i32)?;
    let b = p.bounds()?;
    let s = dpi / 72.0;
    let pix = p.to_pixmap(&Matrix::new_scale(s, s), &Colorspace::device_rgb(), false, false)?;
    let mut png = Vec::new();
    pix.write_to(&mut png, ImageFormat::PNG)?;
    Ok(PagePreview {
        png_base64: base64::engine::general_purpose::STANDARD.encode(png),
        largeur: b.x1 - b.x0,
        hauteur: b.y1 - b.y0,
        nb_pages: nb,
    })
}

/// Recalcule `dans_zone` pour une liste d'occurrences (quand l'utilisateur change les zones).
pub fn tag_zones(occ: &mut [Occurrence], zones: &[Zone]) {
    for o in occ {
        o.dans_zone = zones.is_empty()
            || zones.iter().any(|z| z.page.map(|zp| zp == o.page).unwrap_or(true) && o.rect.center_in(&z.rect));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn motif_mots_entiers() {
        let re = pattern("SOLVAY FRANCE SA");
        assert_eq!(find_all(&re, "SOLVAY  FRANCE SA").len(), 1);
        assert_eq!(find_all(&re, "solvay france sa, x").len(), 1);
        assert_eq!(find_all(&re, "SOLVAY FRANCE SAS").len(), 0);
        let re2 = pattern("SOLVAY FRANCE S.A.");
        assert_eq!(find_all(&re2, "SOLVAY FRANCE S.A.   ").len(), 1);
        assert_eq!(find_all(&re2, "x SOLVAY FRANCE S.A. y SOLVAY FRANCE S.A.").len(), 2);
    }
}

#[cfg(test)]
mod integration {
    use super::*;
    use mupdf::Size;

    /// Fabrique une facture factice avec deux occurrences, l'une en en-tête, l'autre en bas.
    fn facture_test(path: &Path) {
        let mut doc = PdfDocument::new();
        let mut page = doc.new_page(Size::A4).unwrap();
        {
            let mut shape = Shape::new(&mut page).unwrap();
            let o = TextOptions { fontsize: 9.0, ..TextOptions::default() };
            shape.insert_text(Point::new(40.0, 180.0), "SOLVAY FRANCE SA", &o).unwrap();
            shape.insert_text(Point::new(40.0, 600.0), "Adr livr : Solvay France SA, Tavaux", &o).unwrap();
            shape.commit(&mut doc, true).unwrap();
        }
        doc.save(path.to_str().unwrap()).unwrap();
    }

    #[test]
    fn scan_zone_et_application() {
        let dir = std::env::temp_dir().join(format!("rectif-test-{}", std::process::id()));
        let (src, out) = (dir.join("in"), dir.join("out"));
        std::fs::create_dir_all(&src).unwrap();
        facture_test(&src.join("f1.pdf"));
        let rules = vec![Rule { ancien: "SOLVAY FRANCE SA".into(), nouveau: "SYENSQO FRANCE SA".into() }];

        // sans zone : 2 occurrences, toutes retenues
        let r = scan(&list_pdfs(&src), &rules, &[]);
        assert_eq!(r.occurrences.len(), 2);
        assert!(r.occurrences.iter().all(|o| o.dans_zone));

        // zone sur l'en-tête : seule la première est retenue
        let zone = Zone { page: None, rect: BBox { x0: 20.0, y0: 160.0, x1: 400.0, y1: 200.0 }, label: None };
        let r = scan(&list_pdfs(&src), &rules, &[zone]);
        let sel: Vec<_> = r.occurrences.iter().filter(|o| o.dans_zone).cloned().collect();
        assert_eq!(sel.len(), 1);

        let rep = apply(&sel, &out, Some(&src)).unwrap();
        assert_eq!(rep.nb_remplacements, 1);
        assert_eq!(rep.nb_erreurs, 0);

        // le résultat : en-tête remplacé, mention du bas intacte, original inchangé
        let after = scan_file(&out.join("f1.pdf"), &rules, &[]).unwrap();
        assert_eq!(after.len(), 1);
        assert!(after[0].rect.y0 > 500.0);
        let nouveaux = scan_file(&out.join("f1.pdf"), &[Rule { ancien: "SYENSQO FRANCE SA".into(), nouveau: String::new() }], &[]).unwrap();
        assert_eq!(nouveaux.len(), 1);
        assert_eq!(scan_file(&src.join("f1.pdf"), &rules, &[]).unwrap().len(), 2);
        assert!(out.join("rapport.csv").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copie_du_reste_du_lot_et_garde_fou() {
        let dir = std::env::temp_dir().join(format!("rectif-test2-{}", std::process::id()));
        let (src, out) = (dir.join("in"), dir.join("out"));
        std::fs::create_dir_all(src.join("sous")).unwrap();
        facture_test(&src.join("f1.pdf"));
        facture_test(&src.join("sous").join("f2.pdf"));
        let rules = vec![Rule { ancien: "SOLVAY FRANCE SA".into(), nouveau: "SYENSQO FRANCE SA".into() }];
        let files = list_pdfs(&src);
        let r = scan(&files, &rules, &[]);
        // on ne garde que les occurrences de f1 : f2 doit être copiée telle quelle
        let sel: Vec<_> = r.occurrences.iter().filter(|o| o.fichier.ends_with("f1.pdf")).cloned().collect();
        let opts = ApplyOptions { copier_non_modifiees: files.iter().map(|f| f.display().to_string()).collect() };
        let n = std::sync::atomic::AtomicUsize::new(0);
        let rep = apply_with(&sel, &out, Some(&src), &opts, &|_, _| { n.fetch_add(1, std::sync::atomic::Ordering::Relaxed); }).unwrap();
        assert_eq!(rep.nb_copies, 1);
        assert_eq!(rep.nb_erreurs, 0);
        assert_eq!(n.load(std::sync::atomic::Ordering::Relaxed), 2);
        assert!(out.join("sous").join("f2.pdf").exists());
        assert_eq!(std::fs::read(out.join("sous/f2.pdf")).unwrap(), std::fs::read(src.join("sous/f2.pdf")).unwrap());
        // sortie = dossier des originaux : refus
        assert!(apply(&sel, &src, Some(&src)).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn nouveau_nom_plus_long_ne_chevauche_pas_la_suite() {
        let dir = std::env::temp_dir().join(format!("rectif-test3-{}", std::process::id()));
        let (src, out) = (dir.join("in"), dir.join("out"));
        std::fs::create_dir_all(&src).unwrap();
        facture_test(&src.join("f1.pdf"));
        // règle sur un seul mot, nouveau mot plus long : la suite de la ligne doit être décalée
        let rules = vec![Rule { ancien: "SOLVAY".into(), nouveau: "SYENSQO".into() }];
        let r = scan(&list_pdfs(&src), &rules, &[]);
        assert_eq!(r.occurrences.len(), 2);
        let rep = apply(&r.occurrences, &out, Some(&src)).unwrap();
        assert_eq!(rep.nb_erreurs, 0, "{:?}", rep.lignes);
        let txt: String = PdfDocument::open(out.join("f1.pdf").to_str().unwrap()).unwrap().load_page(0).unwrap()
            .to_text_page(TextPageFlags::empty()).unwrap().to_text().unwrap();
        assert!(txt.contains("SYENSQO FRANCE SA"), "{txt}");
        assert!(txt.contains("Adr livr :") && txt.contains("SYENSQO France SA, Tavaux"), "{txt}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn deux_occurrences_sur_la_meme_ligne() {
        let dir = std::env::temp_dir().join(format!("rectif-test4-{}", std::process::id()));
        let (src, out) = (dir.join("in"), dir.join("out"));
        std::fs::create_dir_all(&src).unwrap();
        let mut doc = PdfDocument::new();
        let mut page = doc.new_page(Size::A4).unwrap();
        {
            let mut shape = Shape::new(&mut page).unwrap();
            let o = TextOptions { fontsize: 9.0, ..TextOptions::default() };
            shape.insert_text(Point::new(40.0, 180.0), "SOLVAY et SOLVAY Lyon", &o).unwrap();
            shape.commit(&mut doc, true).unwrap();
        }
        doc.save(src.join("f.pdf").to_str().unwrap()).unwrap();
        let rules = vec![Rule { ancien: "SOLVAY".into(), nouveau: "SYENSQO".into() }];
        let r = scan(&list_pdfs(&src), &rules, &[]);
        assert_eq!(r.occurrences.len(), 2);
        // on n'en retient qu'une : l'autre doit rester intacte
        let rep = apply(&r.occurrences[1..], &out, Some(&src)).unwrap();
        assert_eq!(rep.nb_erreurs, 0, "{:?}", rep.lignes);
        let txt: String = PdfDocument::open(out.join("f.pdf").to_str().unwrap()).unwrap().load_page(0).unwrap()
            .to_text_page(TextPageFlags::empty()).unwrap().to_text().unwrap();
        assert!(txt.contains("SOLVAY et SYENSQO Lyon"), "{txt}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
