# Rectif — renommage de factures PDF en masse

Remplace un texte (typiquement la raison sociale d'un client : `SOLVAY FRANCE SA` → `SYENSQO FRANCE SA`)
dans des centaines de factures PDF, **en conservant la mise en page** : l'ancien texte est réellement
supprimé du PDF (redaction), puis le nouveau est réécrit au même endroit, même taille, même couleur.

## Fonctionnement

1. **Factures** : choisir un dossier (parcouru récursivement) ou glisser-déposer des PDF.
2. **Règles** : `ancien → nouveau`, insensibles à la casse, mots entiers, espaces multiples tolérés.
   Import/export CSV `ancien;nouveau`.
3. **Analyse** : chaque occurrence est listée, facture par facture, et surlignée sur l'aperçu.
4. **Zones** (optionnel) : tracer un cadre sur l'aperçu (ex. blocs d'adresse). Le cadre s'applique
   à toutes les factures du lot (même modèle), sur toutes les pages ou une seule.
   Seules les occurrences dans une zone sont cochées ; chacune reste cochable/décochable à la main
   (clic sur le surlignage ou dans la liste).
5. **Appliquer** : les PDF corrigés sont écrits dans un dossier séparé (arborescence conservée),
   avec un `rapport.csv`. Chaque fichier produit est relu pour vérifier le remplacement.
   **Les originaux ne sont jamais modifiés.**

> ⚠️ Une facture déjà émise ne se « corrige » pas silencieusement : selon ce que valide la compta,
> émettre une facture rectificative (référençant l'originale) ou un avoir + nouvelle facture.

## Structure

```
crates/rectif-core   moteur (Rust + MuPDF) : scan, zones, remplacement, vérification, rapport
                     + binaire `rectif-cli` pour l'usage en ligne de commande
src-tauri            application de bureau Tauri 2 (commandes exposées à l'UI)
src                  interface React + TypeScript
```

## Développement

Prérequis : Rust stable, Node 22 + pnpm, et pour Linux les dépendances Tauri (webkit2gtk-4.1…).
La crate `mupdf` compile MuPDF depuis les sources (premier build ~ quelques minutes).

```bash
pnpm install
pnpm tauri dev          # application
cargo test -p rectif-core

# CLI
cargo run -p rectif-core --bin rectif-cli -- factures/ sortie/ --regles regles.csv --simulation
cargo run -p rectif-core --bin rectif-cli -- factures/ sortie/ --regles regles.csv --zone "*,30,165,560,200" --copier-tout
```

## Builds Windows / macOS

La CI GitHub (`.github/workflows/release.yml`) produit l'installeur Windows (`.exe` NSIS + `.msi`)
et les `.dmg` macOS (Apple Silicon et Intel) : lancer le workflow à la main (onglet Actions) ou
pousser un tag `v0.1.0`. Les binaires ne sont pas signés : avertissement SmartScreen sous Windows,
clic droit → Ouvrir sous macOS.

## Licence

Le moteur s'appuie sur MuPDF (AGPL-3.0). Usage interne : OK. Distribution du logiciel à des tiers :
le code doit être publié sous AGPL, ou une licence commerciale MuPDF (Artifex) est nécessaire.
