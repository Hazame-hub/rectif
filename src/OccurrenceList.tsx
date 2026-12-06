import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { IChevD, IChevR, ISearch, Status } from "./icons";
import { Occurrence, ScanResult, basename } from "./types";

type Props = {
  scan: ScanResult | null;
  occurrences: Occurrence[];
  isSelected: (o: Occurrence) => boolean;
  onToggle: (o: Occurrence) => void;
  setMany: (list: Occurrence[], value: boolean | null) => void;
  hasZones: boolean;
  currentFile: string | null;
  onFocus: (o: Occurrence) => void;
};

type Filtre = "toutes" | "cochees" | "decochees" | "hors_zone";
type Row = { kind: "group"; file: string; list: Occurrence[] } | { kind: "occ"; o: Occurrence };

const fr = (n: number) => n.toLocaleString("fr-FR");

export default function OccurrenceList({ scan, occurrences, isSelected, onToggle, setMany, hasZones, currentFile, onFocus }: Props) {
  const [filtre, setFiltre] = useState<Filtre>("toutes");
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hasZones && filtre === "hors_zone") setFiltre("toutes");
  }, [hasZones, filtre]);

  const visibles = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return occurrences.filter((o) => {
      if (filtre === "cochees" && !isSelected(o)) return false;
      if (filtre === "decochees" && isSelected(o)) return false;
      if (filtre === "hors_zone" && o.dans_zone) return false;
      if (ql && !`${basename(o.fichier)} ${o.contexte}`.toLowerCase().includes(ql)) return false;
      return true;
    });
  }, [occurrences, filtre, q, isSelected]);

  // lignes à plat : en-tête de groupe puis ses occurrences (si déplié)
  const rows: Row[] = useMemo(() => {
    const m = new Map<string, Occurrence[]>();
    for (const o of visibles) {
      const l = m.get(o.fichier);
      if (l) l.push(o);
      else m.set(o.fichier, [o]);
    }
    const out: Row[] = [];
    for (const [file, list] of m) {
      out.push({ kind: "group", file, list });
      if (!collapsed.has(file)) for (const o of list) out.push({ kind: "occ", o });
    }
    return out;
  }, [visibles, collapsed]);

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i].kind === "group" ? 34 : 46),
    overscan: 14,
  });

  // suivre la facture affichée dans l'aperçu
  useEffect(() => {
    if (!currentFile) return;
    const i = rows.findIndex((r) => r.kind === "group" && r.file === currentFile);
    if (i >= 0) virt.scrollToIndex(i, { align: "auto" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFile]);

  if (!scan) {
    return (
      <div className="panel-empty">
        <div className="panel-head">
          <div className="panel-title">Occurrences</div>
        </div>
        <p className="sb-hint pad">Lance l'analyse pour voir chaque endroit où le texte apparaît, facture par facture.</p>
      </div>
    );
  }

  const nbSel = occurrences.reduce((n, o) => n + (isSelected(o) ? 1 : 0), 0);
  const filtres: [Filtre, string, number][] = [
    ["toutes", "Toutes", occurrences.length],
    ["cochees", "Retenues", nbSel],
    ["decochees", "Ignorées", occurrences.length - nbSel],
  ];
  if (hasZones) filtres.push(["hors_zone", "Hors zone", occurrences.filter((o) => !o.dans_zone).length]);

  const toggleGroup = (f: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });

  return (
    <div className="occlist">
      <div className="panel-head">
        <div className="panel-title">
          Occurrences <span className="count">{fr(occurrences.length)}</span>
        </div>
        <div className="panel-sub">
          {fr(scan.nb_fichiers)} PDF · {fr(scan.fichiers_sans_occurrence.length)} sans occurrence
          {scan.erreurs.length > 0 && <span className="bad"> · {fr(scan.erreurs.length)} illisible(s)</span>}
        </div>
      </div>

      <div className="filters">
        <div className="search">
          <ISearch size={13} />
          <input placeholder="Filtrer par fichier ou texte" value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} />
        </div>
        <div className="tabs">
          {filtres.map(([k, l, n]) => (
            <button key={k} className={`tab ${filtre === k ? "on" : ""}`} onClick={() => setFiltre(k)}>
              {l} {k !== "toutes" && <span>{fr(n)}</span>}
            </button>
          ))}
        </div>
        <div className="bulk">
          <button className="btn ghost xs" onClick={() => setMany(visibles, true)}>
            Tout retenir
          </button>
          <button className="btn ghost xs" onClick={() => setMany(visibles, false)}>
            Tout ignorer
          </button>
          <button className="btn ghost xs" onClick={() => setMany(occurrences, null)} title="Revenir à la sélection automatique par zones">
            Réinitialiser
          </button>
          <span className="spacer" />
          <button className="btn ghost xs" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(rows.filter((r) => r.kind === "group").map((r) => (r as { file: string }).file)))}>
            {collapsed.size ? "Tout déplier" : "Tout replier"}
          </button>
        </div>
      </div>

      <div className="vlist" ref={scrollRef}>
        {rows.length === 0 && <p className="sb-hint pad">Rien à afficher avec ce filtre.</p>}
        <div style={{ height: virt.getTotalSize(), position: "relative" }}>
          {virt.getVirtualItems().map((vi) => {
            const r = rows[vi.index];
            const style = { position: "absolute" as const, top: 0, left: 0, right: 0, transform: `translateY(${vi.start}px)` };
            if (r.kind === "group") {
              const sel = r.list.reduce((n, o) => n + (isSelected(o) ? 1 : 0), 0);
              const state = sel === 0 ? "off" : sel === r.list.length ? "on" : "partial";
              return (
                <div key={vi.key} data-index={vi.index} ref={virt.measureElement} style={style}>
                  <div className={`grow-row ${r.file === currentFile ? "current" : ""}`} onClick={() => toggleGroup(r.file)}>
                    <span className="chev">{collapsed.has(r.file) ? <IChevR size={12} /> : <IChevD size={12} />}</span>
                    <button
                      className="status-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMany(r.list, state !== "on");
                      }}
                    >
                      <Status state={state} />
                    </button>
                    <span className="gname" title={r.file}>
                      {basename(r.file)}
                    </span>
                    <span className="gcount">
                      {sel}/{r.list.length}
                    </span>
                  </div>
                </div>
              );
            }
            const o = r.o;
            const sel = isSelected(o);
            return (
              <div key={vi.key} data-index={vi.index} ref={virt.measureElement} style={style}>
                <div className={`orow ${sel ? "" : "off"}`} onClick={() => onFocus(o)}>
                  <button
                    className="status-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggle(o);
                    }}
                  >
                    <Status state={sel ? "on" : "off"} />
                  </button>
                  <div className="otext">
                    <div className="oline">
                      <s>{o.trouve}</s>
                      <span className="arr">→</span>
                      <b>{o.nouveau}</b>
                    </div>
                    <div className="ometa">
                      <span>p.{o.page}</span>
                      {hasZones && !o.dans_zone && <span className="tag">hors zone</span>}
                      {o.contexte.trim() !== o.trouve.trim() && <span className="ctx">{o.contexte}</span>}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
