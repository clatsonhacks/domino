import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;
const s = (p: P) => ({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, ...p });

export const IHome = (p: P) => <svg {...s(p)}><path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1z" /></svg>;
export const ICompass = (p: P) => <svg {...s(p)}><circle cx="12" cy="12" r="8.5" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></svg>;
export const IAsk = (p: P) => <svg {...s(p)}><circle cx="12" cy="12" r="8.5" /><path d="M9.8 9.6a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.4v.4M12 16.6v.1" /></svg>;
export const IPlus = (p: P) => <svg {...s(p)}><path d="M12 5v14M5 12h14" /></svg>;
export const ILayers = (p: P) => <svg {...s(p)}><path d="m12 4 8 4-8 4-8-4z" /><path d="m4 12 8 4 8-4M4 16l8 4 8-4" /></svg>;
export const ISliders = (p: P) => <svg {...s(p)}><path d="M5 7h9M18 7h1M5 17h3M12 17h7" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>;
export const IStar = (p: P) => (
  <svg viewBox="0 0 24 24" aria-hidden {...p}>
    <path d="M12 2.5c.6 5.2 4.3 8.9 9.5 9.5-5.2.6-8.9 4.3-9.5 9.5-.6-5.2-4.3-8.9-9.5-9.5 5.2-.6 8.9-4.3 9.5-9.5z" fill="currentColor" />
  </svg>
);
export const IArrow = (p: P) => <svg {...s(p)}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
export const ISend = (p: P) => <svg {...s(p)}><path d="M20 4 9.5 14.5M20 4l-6.5 16-4-7.5L2 8.5z" /></svg>;
export const IX = (p: P) => <svg {...s(p)}><path d="M6 6l12 12M18 6 6 18" /></svg>;
export const IChain = (p: P) => <svg {...s(p)}><rect x="3" y="8" width="6" height="8" rx="1.5" /><rect x="15" y="8" width="6" height="8" rx="1.5" transform="rotate(12 18 12)" /><path d="M9 12h5" strokeDasharray="1.5 2" /></svg>;
