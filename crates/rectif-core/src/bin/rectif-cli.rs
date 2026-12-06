//! CLI : rectif-cli ENTREE SORTIE --regles regles.csv [-r "ANCIEN=NOUVEAU"] [--zone "page|*,x0,y0,x1,y1"] [--simulation]
use std::path::PathBuf;

use rectif_core::*;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut pos = vec![];
    let mut rules = vec![];
    let mut zones = vec![];
    let mut simulation = false;
    let mut copier_tout = false;
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--regles" => rules.extend(load_rules_csv(&PathBuf::from(it.next().expect("--regles FICHIER"))).expect("CSV de règles")),
            "-r" => {
                let r = it.next().expect("-r ANCIEN=NOUVEAU");
                let (a, n) = r.split_once('=').expect("format ANCIEN=NOUVEAU");
                rules.push(Rule { ancien: a.trim().into(), nouveau: n.trim().into() });
            }
            "--zone" => {
                let z = it.next().expect("--zone page|*,x0,y0,x1,y1");
                let p: Vec<&str> = z.split(',').collect();
                assert_eq!(p.len(), 5, "--zone attend 5 valeurs");
                let f = |i: usize| p[i].trim().parse::<f32>().expect("nombre");
                zones.push(Zone {
                    page: if p[0] == "*" { None } else { Some(p[0].parse().expect("page")) },
                    rect: BBox { x0: f(1), y0: f(2), x1: f(3), y1: f(4) },
                    label: None,
                });
            }
            "--simulation" => simulation = true,
            "--copier-tout" => copier_tout = true,
            "-h" | "--help" => {
                println!("rectif-cli ENTREE SORTIE --regles regles.csv [-r ANCIEN=NOUVEAU] [--zone page|*,x0,y0,x1,y1] [--copier-tout] [--simulation]");
                return;
            }
            _ => pos.push(a),
        }
    }
    if pos.len() != 2 || rules.is_empty() {
        eprintln!("Usage : rectif-cli ENTREE SORTIE --regles regles.csv [--zone ...] [--simulation]");
        std::process::exit(2);
    }
    let entree = PathBuf::from(&pos[0]);
    let sortie = PathBuf::from(&pos[1]);
    let files = list_pdfs(&entree);
    let scan = scan(&files, &rules, &zones);
    let retenues: Vec<Occurrence> = scan.occurrences.iter().filter(|o| o.dans_zone).cloned().collect();
    println!(
        "{} PDF, {} occurrence(s) trouvée(s), {} dans les zones, {} fichier(s) sans occurrence, {} erreur(s)",
        scan.nb_fichiers,
        scan.occurrences.len(),
        retenues.len(),
        scan.fichiers_sans_occurrence.len(),
        scan.erreurs.len()
    );
    for o in &scan.occurrences {
        println!(
            "  [{}] {} p{} « {} » -> « {} »  ({} {:.1}pt @ {:.0},{:.0})  ligne: {}",
            if o.dans_zone { "x" } else { " " },
            o.fichier, o.page, o.trouve, o.nouveau, o.police, o.taille, o.rect.x0, o.rect.y0, o.contexte
        );
    }
    if simulation {
        return;
    }
    let base = if entree.is_dir() { Some(entree.as_path()) } else { None };
    let opts = ApplyOptions {
        copier_non_modifiees: if copier_tout { files.iter().map(|f| f.display().to_string()).collect() } else { vec![] },
    };
    match apply_with(&retenues, &sortie, base, &opts, &|_, _| {}) {
        Ok(r) => println!(
            "{} remplacement(s), {} fichier(s) écrit(s) dont {} copié(s) sans modification, {} erreur(s). Rapport : {}",
            r.nb_remplacements,
            r.fichiers_ecrits.len(),
            r.nb_copies,
            r.nb_erreurs,
            r.rapport_csv
        ),
        Err(e) => {
            eprintln!("Erreur : {e}");
            std::process::exit(1);
        }
    }
}
