// Icônes fines façon Linear (traits 1.5px, 16px)
type P = { size?: number; className?: string };
const S = ({ size = 16, className, children }: P & { children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={className}>
    {children}
  </svg>
);
export const IFolder = (p: P) => <S {...p}><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" /></S>;
export const IFile = (p: P) => <S {...p}><path d="M4 2h5l3 3v8.5a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-11A.5.5 0 0 1 4 2z" /><path d="M9 2v3h3" /></S>;
export const IRules = (p: P) => <S {...p}><path d="M3 5h7M3 11h7" /><path d="m10 3 2.5 2L10 7M10 9l2.5 2-2.5 2" /></S>;
export const IZone = (p: P) => <S {...p}><rect x="2.5" y="3.5" width="11" height="9" rx="1" strokeDasharray="2 1.6" /></S>;
export const IOut = (p: P) => <S {...p}><path d="M8 2.5v7M5 6.5l3 3 3-3" /><path d="M3 11v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V11" /></S>;
export const IPlus = (p: P) => <S {...p}><path d="M8 3.5v9M3.5 8h9" /></S>;
export const IX = (p: P) => <S {...p}><path d="m4.5 4.5 7 7M11.5 4.5l-7 7" /></S>;
export const IChevL = (p: P) => <S {...p}><path d="m10 3.5-4.5 4.5 4.5 4.5" /></S>;
export const IChevR = (p: P) => <S {...p}><path d="m6 3.5 4.5 4.5L6 12.5" /></S>;
export const IChevD = (p: P) => <S {...p}><path d="m4 6 4 4 4-4" /></S>;
export const ISearch = (p: P) => <S {...p}><circle cx="7" cy="7" r="4" /><path d="m10 10 3 3" /></S>;
export const IPlay = (p: P) => <S {...p}><path d="M5 3.5v9l7-4.5z" /></S>;
export const ICheck = (p: P) => <S {...p}><path d="m3.5 8.5 3 3 6-7" /></S>;
export const IImport = (p: P) => <S {...p}><path d="M8 9.5v-7M5 5.5l3-3 3 3" /><path d="M3 11v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V11" /></S>;
export const IZoomIn = (p: P) => <S {...p}><circle cx="7" cy="7" r="4" /><path d="m10 10 3 3M5.5 7h3M7 5.5v3" /></S>;
export const IZoomOut = (p: P) => <S {...p}><circle cx="7" cy="7" r="4" /><path d="m10 10 3 3M5.5 7h3" /></S>;
export const IAlert = (p: P) => <S {...p}><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.5M8 10.8v.2" /></S>;

/** Cercle de statut façon Linear : plein = coché, vide = ignoré, demi = partiel */
export const Status = ({ state, size = 14 }: { state: "on" | "off" | "partial"; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 14 14" className={`status status-${state}`}>
    <circle cx="7" cy="7" r="5.5" fill="none" strokeWidth="1.5" stroke="currentColor" />
    {state === "on" && (
      <>
        <circle cx="7" cy="7" r="5.5" fill="currentColor" />
        <path d="m4.4 7.2 1.8 1.8 3.4-3.6" stroke="var(--bg)" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </>
    )}
    {state === "partial" && <path d="M7 1.5A5.5 5.5 0 0 1 7 12.5z" fill="currentColor" />}
  </svg>
);
