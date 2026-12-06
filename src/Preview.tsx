import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IChevL, IChevR, IZone, IZoomIn, IZoomOut } from "./icons";
import { BBox, Occurrence, PagePreview, Zone } from "./types";

type Props = {
  file: string;
  page: number;
  setPage: (p: number) => void;
  occurrences: Occurrence[];
  isSelected: (o: Occurrence) => boolean;
  onToggle: (o: Occurrence) => void;
  zones: Zone[];
  onAddZone: (z: Zone) => void;
  focusId: string | null;
  draw: boolean;
  setDraw: (d: boolean) => void;
};

export default function Preview({ file, page, setPage, occurrences, isSelected, onToggle, zones, onAddZone, focusId, draw, setDraw }: Props) {
  const [preview, setPreview] = useState<PagePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [allPages, setAllPages] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<{ a: [number, number]; b: [number, number] } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    invoke<PagePreview>("render_page", { file, page, dpi: 130 })
      .then((p) => !cancelled && setPreview(p))
      .catch((e) => !cancelled && setErr(String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [file, page]);

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`occ-${focusId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusId, preview]);

  const toPdf = (e: React.PointerEvent): [number, number] => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };
  const onDown = (e: React.PointerEvent) => {
    if (!draw) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toPdf(e);
    setDrag({ a: p, b: p });
  };
  const onMove = (e: React.PointerEvent) => drag && setDrag({ ...drag, b: toPdf(e) });
  const onUp = () => {
    if (!drag) return;
    const r: BBox = {
      x0: Math.min(drag.a[0], drag.b[0]),
      y0: Math.min(drag.a[1], drag.b[1]),
      x1: Math.max(drag.a[0], drag.b[0]),
      y1: Math.max(drag.a[1], drag.b[1]),
    };
    setDrag(null);
    if (r.x1 - r.x0 > 4 && r.y1 - r.y0 > 4) {
      onAddZone({ page: allPages ? null : page, rect: r });
      setDraw(false);
    }
  };

  const visibleZones = zones.map((z, i) => ({ z, i })).filter(({ z }) => z.page === null || z.page === page);
  const nbSel = occurrences.filter(isSelected).length;

  return (
    <div className="preview">
      <div className="toolbar">
        <button className={`btn ${draw ? "active" : "ghost"}`} onClick={() => setDraw(!draw)}>
          <IZone size={14} /> {draw ? "Trace le cadre…" : "Dessiner une zone"} <kbd>Z</kbd>
        </button>
        <label className="toggle sm">
          <input type="checkbox" checked={allPages} onChange={(e) => setAllPages(e.target.checked)} />
          <span className="track">
            <span className="thumb" />
          </span>
          Toutes les pages
        </label>
        <span className="tb-sep" />
        {occurrences.length > 0 && (
          <span className="tb-info">
            {nbSel}/{occurrences.length} sur cette page
          </span>
        )}
        <span className="spacer" />
        {preview && preview.nb_pages > 1 && (
          <div className="seg">
            <button className="btn ghost icon" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <IChevL size={14} />
            </button>
            <span className="tb-info">
              Page {page}/{preview.nb_pages}
            </span>
            <button className="btn ghost icon" disabled={page >= preview.nb_pages} onClick={() => setPage(page + 1)}>
              <IChevR size={14} />
            </button>
            <span className="tb-sep" />
          </div>
        )}
        <div className="seg">
          <button className="btn ghost icon" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>
            <IZoomOut size={14} />
          </button>
          <span className="tb-info zoom">{Math.round(zoom * 100)}%</span>
          <button className="btn ghost icon" onClick={() => setZoom((z) => Math.min(3, z + 0.25))}>
            <IZoomIn size={14} />
          </button>
        </div>
      </div>

      <div className="canvas">
        {err && <div className="sb-warn">{err}</div>}
        {preview && (
          <div className={`sheet ${draw ? "drawing" : ""} ${loading ? "loading" : ""}`} style={{ width: `calc(${zoom} * min(820px, 100%))` }}>
            <img src={`data:image/png;base64,${preview.png_base64}`} alt="" draggable={false} />
            <svg ref={svgRef} viewBox={`0 0 ${preview.largeur} ${preview.hauteur}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
              {visibleZones.map(({ z, i }) => (
                <g key={`z${i}`} className="zone">
                  <rect x={z.rect.x0} y={z.rect.y0} width={z.rect.x1 - z.rect.x0} height={z.rect.y1 - z.rect.y0} rx={2} />
                  <g transform={`translate(${z.rect.x0}, ${z.rect.y0 - 9})`}>
                    <rect className="zone-tag" width={z.page === null ? 62 : 30} height={8} rx={2} />
                    <text x={3} y={5.9}>
                      Zone {i + 1}
                      {z.page === null ? " · toutes pages" : ""}
                    </text>
                  </g>
                </g>
              ))}
              {occurrences.map((o) => {
                const sel = isSelected(o);
                const pad = 1.5;
                return (
                  <g key={o.id} id={`occ-${o.id}`} className={`occ ${sel ? "sel" : "unsel"} ${o.id === focusId ? "focus" : ""}`} onClick={() => !draw && onToggle(o)}>
                    <rect x={o.rect.x0 - pad} y={o.rect.y0 - pad} width={o.rect.x1 - o.rect.x0 + 2 * pad} height={o.rect.y1 - o.rect.y0 + 2 * pad} rx={1.5} />
                    <title>
                      {o.trouve} → {o.nouveau} · {sel ? "sera remplacé" : "ignoré"} (clic pour basculer)
                    </title>
                  </g>
                );
              })}
              {drag && (
                <rect
                  className="dragrect"
                  x={Math.min(drag.a[0], drag.b[0])}
                  y={Math.min(drag.a[1], drag.b[1])}
                  width={Math.abs(drag.b[0] - drag.a[0])}
                  height={Math.abs(drag.b[1] - drag.a[1])}
                  rx={2}
                />
              )}
            </svg>
          </div>
        )}
      </div>

      <div className="legend">
        <span>
          <i className="sw sel" /> Remplacé
        </span>
        <span>
          <i className="sw unsel" /> Ignoré
        </span>
        <span>
          <i className="sw zone" /> Zone
        </span>
        <span className="legend-hint">Clic sur un surlignage pour l'inclure ou l'exclure</span>
      </div>
    </div>
  );
}
