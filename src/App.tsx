import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import Preview from "./Preview";
import OccurrenceList from "./OccurrenceList";
import { IAlert, IChevL, IChevR, IFile, IFolder, IImport, IOut, IPlay, IPlus, IRules, IX, IZone, ICheck } from "./icons";
import { ApplyOptions, ApplyReport, Occurrence, Progress, Rule, ScanResult, Zone, basename, dirname, inZones } from "./types";

const sep = (p: string) => (p.includes("\\") ? "\\" : "/");
const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl";

export default function App() {
  const [files, setFiles] = useState<string[]>([]);
  const [baseDir, setBaseDir] = useState<string | null>(null);
  const [rules, setRules] = useState<Rule[]>([{ ancien: "", nouveau: "" }]);

  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanKey, setScanKey] = useState("");
  const [busy, setBusy] = useState<null | "analyse" | "ecriture">(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [zones, setZones] = useState<Zone[]>([]);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [draw, setDraw] = useState(false);

  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [focusId, setFocusId] = useState<string | null>(null);

  const [outDir, setOutDir] = useState("");
  const [copyAll, setCopyAll] = useState(true);
  const [report, setReport] = useState<ApplyReport | null>(null);

  const validRules = rules.filter((r) => r.ancien.trim() !== "");
  const currentKey = JSON.stringify([validRules, files]);
  const stale = scan !== null && scanKey !== currentKey;

  useEffect(() => {
    const un = listen<Progress>("progress", (e) => setProgress(e.payload));
    return () => void un.then((f) => f());
  }, []);

  // ---------- fichiers
  const addPaths = useCallback(async (paths: string[], isFolder: boolean) => {
    if (paths.length === 0) return;
    const pdfs = await invoke<string[]>("list_pdfs", { paths });
    setFiles((prev) => Array.from(new Set([...prev, ...pdfs])).sort());
    if (isFolder && paths.length === 1) {
      setBaseDir(paths[0]);
      setOutDir((o) => o || `${paths[0]}_corrigees`);
    } else if (pdfs.length > 0) {
      setOutDir((o) => o || `${dirname(pdfs[0])}${sep(pdfs[0])}factures_corrigees`);
    }
    setCurrentFile((c) => c ?? pdfs[0] ?? null);
    setReport(null);
  }, []);

  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent(async (e) => {
      if (e.payload.type === "drop") {
        const paths = e.payload.paths;
        await addPaths(paths, paths.length === 1 && !paths[0].toLowerCase().endsWith(".pdf"));
      }
    });
    return () => void un.then((f) => f());
  }, [addPaths]);

  const pickFolder = async () => {
    const d = await open({ directory: true, title: "Dossier de factures" });
    if (typeof d === "string") addPaths([d], true);
  };
  const pickFiles = async () => {
    const f = await open({ multiple: true, title: "Factures PDF", filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (Array.isArray(f)) addPaths(f, false);
  };
  const clearFiles = () => {
    setFiles([]);
    setBaseDir(null);
    setScan(null);
    setCurrentFile(null);
    setOverrides({});
    setReport(null);
    setOutDir("");
  };

  // ---------- règles
  const setRule = (i: number, patch: Partial<Rule>) => setRules((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const importRules = async () => {
    const f = await open({ title: "Règles (CSV ancien;nouveau)", filters: [{ name: "CSV", extensions: ["csv", "txt"] }] });
    if (typeof f !== "string") return;
    try {
      const r = await invoke<Rule[]>("load_rules_csv", { path: f });
      if (r.length) setRules(r);
    } catch (e) {
      setError(String(e));
    }
  };
  const exportRules = async () => {
    const f = await save({ title: "Enregistrer les règles", defaultPath: "regles.csv", filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (f) await invoke("save_rules_csv", { path: f, rules: validRules });
  };

  // ---------- analyse
  const canScan = files.length > 0 && validRules.length > 0 && busy === null;
  const runScan = async () => {
    if (!canScan) return;
    (document.activeElement as HTMLElement | null)?.blur(); // libère les raccourcis clavier
    setError(null);
    setReport(null);
    setBusy("analyse");
    setProgress({ etape: "analyse", fait: 0, total: files.length });
    try {
      const r = await invoke<ScanResult>("scan", { files, rules: validRules, zones });
      setScan(r);
      setScanKey(currentKey);
      setOverrides({});
      const first = r.occurrences[0];
      if (first) {
        setCurrentFile(first.fichier);
        setCurrentPage(first.page);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  // ---------- sélection
  const occurrences: Occurrence[] = useMemo(() => (scan?.occurrences ?? []).map((o) => ({ ...o, dans_zone: inZones(o, zones) })), [scan, zones]);
  const isSelected = useCallback((o: Occurrence) => overrides[o.id] ?? o.dans_zone, [overrides]);
  const selected = useMemo(() => occurrences.filter(isSelected), [occurrences, isSelected]);
  const toggle = useCallback((o: Occurrence) => setOverrides((ov) => ({ ...ov, [o.id]: !(ov[o.id] ?? o.dans_zone) })), []);
  const setMany = useCallback(
    (list: Occurrence[], value: boolean | null) =>
      setOverrides((ov) => {
        const n = { ...ov };
        for (const o of list) {
          if (value === null) delete n[o.id];
          else n[o.id] = value;
        }
        return n;
      }),
    [],
  );

  // ---------- application
  const nbFilesSelected = useMemo(() => new Set(selected.map((o) => o.fichier)).size, [selected]);
  const canApply = selected.length > 0 && !!outDir && busy === null && !stale;
  const pickOut = async () => {
    const d = await open({ directory: true, title: "Dossier de sortie" });
    if (typeof d === "string") setOutDir(d);
  };
  const runApply = async () => {
    if (!canApply) return;
    setError(null);
    setBusy("ecriture");
    setProgress({ etape: "ecriture", fait: 0, total: copyAll ? files.length : nbFilesSelected });
    try {
      const options: ApplyOptions = { copier_non_modifiees: copyAll ? files : [] };
      const r = await invoke<ApplyReport>("apply", { selected, outDir, baseDir, options });
      setReport(r);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  // ---------- navigation
  const fileIndex = currentFile ? files.indexOf(currentFile) : -1;
  const goFile = (d: number) => {
    const n = files[fileIndex + d];
    if (n) {
      setCurrentFile(n);
      setCurrentPage(1);
    }
  };

  // ---------- raccourcis clavier
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA";
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) runApply();
        else runScan();
        return;
      }
      if (typing) return;
      if (e.key === "z" || e.key === "Z") setDraw((d) => !d);
      else if (e.key === "Escape") setDraw(false);
      else if (e.key === "ArrowRight" || e.key === "j") goFile(1);
      else if (e.key === "ArrowLeft" || e.key === "k") goFile(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const pct = progress ? (100 * progress.fait) / Math.max(progress.total, 1) : 0;

  return (
    <div className="app">
      {/* ------------------------------------------------ barre latérale */}
      <aside className="sidebar">
        <div className="workspace">
          <span className="logo">R</span>
          <span className="ws-name">Rectif</span>
          <span className="ws-sub">factures</span>
        </div>

        <div className="sb-section">
          <div className="sb-title">
            <IFile size={14} /> Factures
            {files.length > 0 && <span className="count">{files.length}</span>}
          </div>
          <div className="btn-row">
            <button className="btn" onClick={pickFolder}>
              <IFolder size={14} /> Dossier
            </button>
            <button className="btn" onClick={pickFiles}>
              <IFile size={14} /> Fichiers
            </button>
            {files.length > 0 && (
              <button className="btn ghost icon" title="Vider le lot" onClick={clearFiles}>
                <IX size={14} />
              </button>
            )}
          </div>
          <p className="sb-hint">{files.length === 0 ? "Ou glisse un dossier dans la fenêtre." : baseDir ? basename(baseDir) : "Sélection de fichiers"}</p>
        </div>

        <div className="sb-section">
          <div className="sb-title">
            <IRules size={14} /> Règles
            <span className="spacer" />
            <button className="btn ghost icon xs" title="Importer un CSV" onClick={importRules}>
              <IImport size={13} />
            </button>
            <button className="btn ghost icon xs" title="Exporter en CSV" onClick={exportRules} disabled={!validRules.length}>
              <IOut size={13} />
            </button>
          </div>
          <div className="rules">
            {rules.map((r, i) => (
              <div className="rule" key={i}>
                <input className="field" placeholder="Ancien texte" value={r.ancien} onChange={(e) => setRule(i, { ancien: e.target.value })} spellCheck={false} />
                <input className="field new" placeholder="Nouveau texte" value={r.nouveau} onChange={(e) => setRule(i, { nouveau: e.target.value })} spellCheck={false} />
                <button
                  className="btn ghost icon xs rule-x"
                  title="Supprimer la règle"
                  onClick={() => setRules((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [{ ancien: "", nouveau: "" }]))}
                >
                  <IX size={12} />
                </button>
              </div>
            ))}
          </div>
          <button className="btn ghost add" onClick={() => setRules((rs) => [...rs, { ancien: "", nouveau: "" }])}>
            <IPlus size={13} /> Ajouter une règle
          </button>
          <button className="btn primary full" disabled={!canScan} onClick={runScan}>
            <IPlay size={12} /> {scan && !stale ? "Relancer l'analyse" : "Analyser"}
            <kbd>{MOD}</kbd>
            <kbd>↵</kbd>
          </button>
          {stale && (
            <p className="sb-warn">
              <IAlert size={13} /> Règles ou fichiers modifiés depuis l'analyse.
            </p>
          )}
        </div>

        <div className="sb-section">
          <div className="sb-title">
            <IZone size={14} /> Zones
            {zones.length > 0 && <span className="count">{zones.length}</span>}
            <span className="spacer" />
            {zones.length > 0 && (
              <button className="btn ghost xs" onClick={() => setZones([])}>
                Tout effacer
              </button>
            )}
          </div>
          {zones.length === 0 ? (
            <p className="sb-hint">
              Aucune zone, donc toutes les occurrences sont retenues. Appuie sur <kbd>Z</kbd> et trace un cadre sur l'aperçu pour cibler une partie de la facture.
            </p>
          ) : (
            <div className="zones">
              {zones.map((z, i) => (
                <div className="zone-item" key={i}>
                  <span className="zone-swatch" />
                  <span className="zone-name">Zone {i + 1}</span>
                  <button
                    className="pill"
                    title="Basculer entre toutes les pages et la page affichée"
                    onClick={() => setZones((zs) => zs.map((x, j) => (j === i ? { ...x, page: x.page === null ? currentPage : null } : x)))}
                  >
                    {z.page === null ? "Toutes les pages" : `Page ${z.page}`}
                  </button>
                  <button className="btn ghost icon xs" onClick={() => setZones((zs) => zs.filter((_, j) => j !== i))}>
                    <IX size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sb-section sb-out">
          <div className="sb-title">
            <IOut size={14} /> Sortie
          </div>
          <div className="out-row">
            <input className="field mono" value={outDir} onChange={(e) => setOutDir(e.target.value)} placeholder="Dossier de sortie" spellCheck={false} />
            <button className="btn icon" onClick={pickOut} title="Choisir">
              <IFolder size={14} />
            </button>
          </div>
          <label className="toggle">
            <input type="checkbox" checked={copyAll} onChange={(e) => setCopyAll(e.target.checked)} />
            <span className="track">
              <span className="thumb" />
            </span>
            Copier aussi les factures non modifiées
          </label>
          <p className="sb-hint">Les originaux ne sont jamais touchés. Un rapport.csv accompagne la sortie.</p>
          <button className="btn accent full" disabled={!canApply} onClick={runApply} title={`Raccourci : ${MOD} ⇧ ↵`}>
            <span>Appliquer</span>
            <span className="btn-meta">
              {selected.length.toLocaleString("fr-FR")} rempl. · {nbFilesSelected.toLocaleString("fr-FR")} fichier{nbFilesSelected > 1 ? "s" : ""}
            </span>
          </button>
        </div>
      </aside>

      {/* ------------------------------------------------ aperçu */}
      <main className="main">
        <header className="main-head">
          {currentFile ? (
            <>
              <div className="crumbs">
                <span className="crumb-muted">{baseDir ? basename(baseDir) : "Factures"}</span>
                <IChevR size={12} className="crumb-sep" />
                <span className="crumb" title={currentFile}>
                  {basename(currentFile)}
                </span>
              </div>
              <div className="nav">
                <span className="nav-count">
                  {(fileIndex + 1).toLocaleString("fr-FR")} / {files.length.toLocaleString("fr-FR")}
                </span>
                <button className="btn ghost icon" disabled={fileIndex <= 0} onClick={() => goFile(-1)} title="Précédente (←)">
                  <IChevL size={14} />
                </button>
                <button className="btn ghost icon" disabled={fileIndex >= files.length - 1} onClick={() => goFile(1)} title="Suivante (→)">
                  <IChevR size={14} />
                </button>
              </div>
            </>
          ) : (
            <div className="crumbs">
              <span className="crumb-muted">Aucune facture</span>
            </div>
          )}
          {busy && progress && (
            <div className="progress">
              <span>
                {busy === "analyse" ? "Analyse" : "Écriture"} {progress.fait.toLocaleString("fr-FR")}/{progress.total.toLocaleString("fr-FR")}
              </span>
              <div className="bar">
                <div style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
        </header>

        {currentFile ? (
          <Preview
            file={currentFile}
            page={currentPage}
            setPage={setCurrentPage}
            occurrences={occurrences.filter((o) => o.fichier === currentFile && o.page === currentPage)}
            isSelected={isSelected}
            onToggle={toggle}
            zones={zones}
            onAddZone={(z) => setZones((zs) => [...zs, z])}
            focusId={focusId}
            draw={draw}
            setDraw={setDraw}
          />
        ) : (
          <div className="empty">
            <div className="empty-art">
              <IFolder size={22} />
            </div>
            <h3>Dépose un dossier de factures</h3>
            <p>Rectif repère le texte à remplacer, te laisse cibler des zones et trier les occurrences, puis réécrit les PDF à l'identique.</p>
            <div className="btn-row center">
              <button className="btn primary" onClick={pickFolder}>
                <IFolder size={14} /> Choisir un dossier
              </button>
              <button className="btn" onClick={pickFiles}>
                Choisir des fichiers
              </button>
            </div>
            <div className="shortcuts">
              <span>
                <kbd>{MOD}</kbd>
                <kbd>↵</kbd> analyser
              </span>
              <span>
                <kbd>Z</kbd> zone
              </span>
              <span>
                <kbd>←</kbd>
                <kbd>→</kbd> factures
              </span>
              <span>
                <kbd>{MOD}</kbd>
                <kbd>⇧</kbd>
                <kbd>↵</kbd> appliquer
              </span>
            </div>
          </div>
        )}
      </main>

      {/* ------------------------------------------------ panneau droit */}
      <aside className="panel">
        {report ? (
          <ReportPanel report={report} onClose={() => setReport(null)} outDir={outDir} />
        ) : (
          <OccurrenceList
            scan={scan}
            occurrences={occurrences}
            isSelected={isSelected}
            onToggle={toggle}
            setMany={setMany}
            hasZones={zones.length > 0}
            currentFile={currentFile}
            onFocus={(o) => {
              setCurrentFile(o.fichier);
              setCurrentPage(o.page);
              setFocusId(o.id);
            }}
          />
        )}
      </aside>

      {error && (
        <div className="toast" onClick={() => setError(null)}>
          <IAlert size={14} />
          <span>{error}</span>
          <IX size={12} />
        </div>
      )}
    </div>
  );
}

function ReportPanel({ report, onClose, outDir }: { report: ApplyReport; onClose: () => void; outDir: string }) {
  const errs = report.lignes.filter((l) => l.statut.startsWith("ERREUR"));
  const fr = (n: number) => n.toLocaleString("fr-FR");
  return (
    <div className="report">
      <div className="panel-head">
        <div className="panel-title">
          <span className={`done-badge ${report.nb_erreurs ? "bad" : ""}`}>{report.nb_erreurs ? <IAlert size={12} /> : <ICheck size={12} />}</span>
          {report.nb_erreurs ? "Terminé avec des erreurs" : "Terminé"}
        </div>
      </div>
      <div className="stats">
        <div className="stat">
          <span className="stat-n">{fr(report.nb_remplacements)}</span>
          <span className="stat-l">remplacements</span>
        </div>
        <div className="stat">
          <span className="stat-n">{fr(report.fichiers_ecrits.length - report.nb_copies)}</span>
          <span className="stat-l">factures modifiées</span>
        </div>
        <div className="stat">
          <span className="stat-n">{fr(report.nb_copies)}</span>
          <span className="stat-l">copiées telles quelles</span>
        </div>
        <div className={`stat ${report.nb_erreurs ? "bad" : ""}`}>
          <span className="stat-n">{fr(report.nb_erreurs)}</span>
          <span className="stat-l">erreurs</span>
        </div>
      </div>
      {errs.length > 0 && (
        <div className="errors">
          {errs.map((e, i) => (
            <div key={i} className="err-row">
              <span className="err-file">{basename(e.fichier)}</span>
              <span className="err-msg">{e.statut}</span>
            </div>
          ))}
        </div>
      )}
      <div className="report-actions">
        <button className="btn primary full" onClick={() => openPath(outDir)}>
          <IFolder size={14} /> Ouvrir le dossier de sortie
        </button>
        <button className="btn full" onClick={() => openPath(report.rapport_csv)}>
          Ouvrir rapport.csv
        </button>
        <button className="btn ghost full" onClick={onClose}>
          Retour aux occurrences
        </button>
      </div>
      <p className="note">
        Facture déjà émise : selon ce que valide la compta, ajoute la mention « facture rectificative » ou passe par un avoir suivi d'une nouvelle facture.
      </p>
    </div>
  );
}
