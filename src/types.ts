export type Rule = { ancien: string; nouveau: string };
export type BBox = { x0: number; y0: number; x1: number; y1: number };
export type Zone = { page: number | null; rect: BBox; label?: string | null };

export type Occurrence = {
  id: string;
  fichier: string;
  page: number;
  trouve: string;
  regle: number;
  nouveau: string;
  contexte: string;
  rect: BBox;
  origine: [number, number];
  taille: number;
  police: string;
  gras: boolean;
  couleur: number;
  dans_zone: boolean;
};

export type LigneRapport = { fichier: string; page: string; ancien: string; nouveau: string; statut: string };

export type ScanResult = {
  occurrences: Occurrence[];
  fichiers_sans_occurrence: string[];
  erreurs: LigneRapport[];
  nb_fichiers: number;
};

export type ApplyReport = {
  lignes: LigneRapport[];
  fichiers_ecrits: string[];
  nb_remplacements: number;
  nb_erreurs: number;
  nb_copies: number;
  rapport_csv: string;
};

export type PagePreview = { png_base64: string; largeur: number; hauteur: number; nb_pages: number };

export type Progress = { etape: "analyse" | "ecriture"; fait: number; total: number };

/** Même logique que rectif-core::tag_zones : centre de l'occurrence dans une zone. */
export function inZones(o: Occurrence, zones: Zone[]): boolean {
  if (zones.length === 0) return true;
  const cx = (o.rect.x0 + o.rect.x1) / 2;
  const cy = (o.rect.y0 + o.rect.y1) / 2;
  return zones.some((z) => {
    if (z.page !== null && z.page !== o.page) return false;
    const r = z.rect;
    return cx >= Math.min(r.x0, r.x1) && cx <= Math.max(r.x0, r.x1) && cy >= Math.min(r.y0, r.y1) && cy <= Math.max(r.y0, r.y1);
  });
}

export const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const dirname = (p: string) => p.replace(/[\\/][^\\/]*$/, "");

export type ApplyOptions = { copier_non_modifiees: string[] };
