/** Helpers for drawing chains of linked events. */

export interface ChainNode {
  id: string;
  label: string;
  parent: string | null;
  /** Chance it happens, 0–100. */
  prob?: number;
  resolved?: "happened" | "did not happen" | null;
  window?: { start: string; end: string };
}

/** The link into a child event: its chance if the event before happens, and if it does not (0–100). */
export interface ChainLink {
  yes: number;
  no: number;
  /** The AI forecasters' view of the same link, when known. */
  ai?: { yes: number; no: number };
  weak?: boolean;
  note?: string;
}

/** "BTC down ≥ 0.49% (60 min)" → "BTC". */
export const shortLabel = (label: string) => label.split(/\s+/)[0] ?? label;

export const fmtPct = (p: number) => `${p.toFixed(p >= 10 || p === 0 ? 0 : 1)}%`;

const parsePath = (path: string) => Object.fromEntries(path.split(", ").map((s) => s.split("=") as [string, string]));

/**
 * The market's live price for a link, read from its path prices:
 * P(child | parent happened) and P(child | parent did not).
 */
export function linkFromPaths(paths: { path: string; probability: number }[], parent: string, child: string): { yes: number; no: number } | undefined {
  let py = 0, pyc = 0, pn = 0, pnc = 0;
  for (const p of paths) {
    const s = parsePath(p.path);
    if (s[parent] === undefined || s[child] === undefined) continue;
    if (s[parent] === "yes") {
      py += p.probability;
      if (s[child] === "yes") pyc += p.probability;
    } else {
      pn += p.probability;
      if (s[child] === "yes") pnc += p.probability;
    }
  }
  if (py + pn === 0) return undefined;
  // A side with no weight left (the earlier event already settled) has no price: NaN.
  return { yes: py > 0 ? (pyc / py) * 100 : NaN, no: pn > 0 ? (pnc / pn) * 100 : NaN };
}

/** Nodes in a straight line when only the order is known. */
export const linear = <T extends { id: string }>(xs: T[]) => xs.map((x, i) => ({ ...x, parent: i === 0 ? null : xs[i - 1]!.id }));
