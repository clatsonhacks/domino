"use client";

import { fmtPct, shortLabel, type ChainLink, type ChainNode } from "@/lib/chain";
import { useNow, useWidth } from "@/lib/hooks";

const RAIL_MIN = 190;
const RAIL_MAX = 420;
const ROW_GAP = 30;
const hhmm = (iso: string) => new Date(iso).toISOString().slice(11, 16);

interface Pos {
  x: number;
  y: number;
}

function layout(nodes: ChainNode[], W: number) {
  const depth: Record<string, number> = {};
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const d = (n: ChainNode): number => {
    if (depth[n.id] !== undefined) return depth[n.id]!;
    const p = n.parent ? byId.get(n.parent) : undefined;
    return (depth[n.id] = p ? d(p) + 1 : 0);
  };
  nodes.forEach(d);
  const D = Math.max(...nodes.map((n) => depth[n.id]!)) + 1;
  const row: Record<string, number> = {};
  const next: number[] = [];
  for (const n of nodes) {
    const k = depth[n.id]!;
    const want = n.parent ? (row[n.parent] ?? 0) : 0;
    const r = Math.max(want, next[k] ?? 0);
    row[n.id] = r;
    next[k] = r + 1;
  }
  const R = Math.max(...Object.values(row)) + 1;
  const tileW = Math.round(Math.max(124, Math.min(172, (W - (D - 1) * RAIL_MIN) / D)));
  const tileH = Math.round(tileW * 1.36);
  const rail = D > 1 ? Math.max(RAIL_MIN, Math.min(RAIL_MAX, (W - D * tileW) / (D - 1))) : 0;
  const pos: Record<string, Pos> = {};
  for (const n of nodes) pos[n.id] = { x: depth[n.id]! * (tileW + rail), y: row[n.id]! * (tileH + ROW_GAP) };
  return { tileW, tileH, rail, pos, width: D * tileW + (D - 1) * rail, height: R * tileH + (R - 1) * ROW_GAP };
}

function Tile({ n, i, w, h, at, sel, onPick }: { n: ChainNode; i: number; w: number; h: number; at: Pos; sel: boolean; onPick?(id: string): void }) {
  const state = n.resolved === "happened" ? "is-yes" : n.resolved === "did not happen" ? "is-no" : "is-open";
  const p = n.prob ?? 0;
  return (
    <button
      type="button"
      className={`cg-tile ${state}${sel ? " is-sel" : ""}`}
      style={{ left: at.x, top: at.y, width: w, height: h }}
      onClick={() => onPick?.(n.id)}
      disabled={!onPick || !!n.resolved}
      aria-label={`${n.label}: ${n.resolved ?? (n.prob !== undefined ? `${Math.round(p)} percent` : "not priced yet")}`}
    >
      <span className="cg-tile__top">
        <span className="cg-tile__n">{String(i + 1).padStart(2, "0")}</span>
        <span className="cg-tile__sym">{shortLabel(n.label)}</span>
      </span>
      <span className="cg-tile__label">{n.label.replace(/^\S+\s/, "")}</span>
      <span className="cg-tile__split" aria-hidden>
        <i />
      </span>
      <span className="cg-tile__pct">{n.resolved ? (n.resolved === "happened" ? "fell" : "stood") : n.prob !== undefined ? fmtPct(p) : "—"}</span>
      <span className="cg-tile__state">{n.resolved ? (n.resolved === "happened" ? "happened" : "did not happen") : n.window ? `${hhmm(n.window.start)}–${hhmm(n.window.end)} utc` : "chance"}</span>
      {!n.resolved && n.prob !== undefined && (
        <span className="cg-tile__meter" aria-hidden>
          <i style={{ height: `${Math.max(3, p)}%` }} />
        </span>
      )}
    </button>
  );
}

function Rail({ parent, link, left, top, width }: { parent: ChainNode; link?: ChainLink; left: number; top: number; width: number }) {
  const sym = shortLabel(parent.label);
  const yesOn = parent.resolved === "happened";
  const noOn = parent.resolved === "did not happen";
  const lane = (label: string, v: number | undefined, on: boolean, off: boolean) => (
    <div className={`cg-lane${on ? " is-on" : ""}${off ? " is-off" : ""}`}>
      <span className="cg-lane__k">{label}</span>
      <b>{v !== undefined && Number.isFinite(v) ? fmtPct(v) : "—"}</b>
      <span className="cg-lane__bar">
        <i style={{ width: `${Number.isFinite(v) ? Math.max(2, v ?? 0) : 0}%` }} />
      </span>
    </div>
  );
  const lift = link && Number.isFinite(link.yes - link.no) ? link.yes - link.no : undefined;
  return (
    <div className={`cg-rail${link?.weak ? " is-weak" : ""}`} style={{ left, top, width }}>
      {lane(`if ${sym} happens`, link?.yes, yesOn, noOn)}
      {lane("if it does not", link?.no, noOn, yesOn)}
      <div className="cg-rail__foot">
        <span>{lift !== undefined ? `${lift >= 0 ? "+" : "−"}${Math.abs(lift).toFixed(0)} pts${link?.weak ? " · weak" : ""}` : link ? "settled" : "not priced yet"}</span>
        {link?.ai && (
          <span title="The AI forecasters' view of this link">
            ai {Math.round(link.ai.yes)} / {Math.round(link.ai.no)}
          </span>
        )}
        {link?.note && <span>{link.note}</span>}
      </div>
    </div>
  );
}

function Ruler({ nodes, width }: { nodes: ChainNode[]; width: number }) {
  const now = useNow(30_000);
  const ws = nodes.filter((n) => n.window);
  if (ws.length !== nodes.length || ws.length === 0) return null;
  const lo = Math.min(...ws.map((n) => Date.parse(n.window!.start)));
  const hi = Math.max(...ws.map((n) => Date.parse(n.window!.end)));
  const pad = (hi - lo) * 0.02 || 60_000;
  const x = (t: number) => ((t - (lo - pad)) / (hi - lo + 2 * pad)) * width;
  const showNow = now >= lo - pad && now <= hi + pad;
  return (
    <svg className="cg-ruler" width={width} height={46} role="img" aria-label="When each event is measured">
      <line x1={0} x2={width} y1={14} y2={14} className="cg-ruler__axis" />
      {ws.map((n) => {
        const s = x(Date.parse(n.window!.start));
        const e = x(Date.parse(n.window!.end));
        const cls = n.resolved === "happened" ? "is-yes" : n.resolved === "did not happen" ? "is-no" : "";
        return (
          <g key={n.id}>
            <rect x={s + 1} y={10} width={Math.max(3, e - s - 2)} height={8} rx={2} className={`cg-ruler__win ${cls}`} />
            <text x={s + 2} y={36} className="cg-ruler__t">
              {shortLabel(n.label)} {hhmm(n.window!.start)}
            </text>
          </g>
        );
      })}
      {showNow && (
        <g>
          <line x1={x(now)} x2={x(now)} y1={2} y2={24} className="cg-ruler__now" />
          <text x={x(now) + 4} y={8} className="cg-ruler__nowt">
            now
          </text>
        </g>
      )}
    </svg>
  );
}

/**
 * A chain of linked events drawn as dominoes: each tile is an event with its chance,
 * each rail is the link into the next one, priced both ways.
 */
export function ChainGraph({ nodes, links, selected, onPick, ruler = true }: { nodes: ChainNode[]; links: Record<string, ChainLink | undefined>; selected?: string; onPick?(id: string): void; ruler?: boolean }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  if (nodes.length === 0) return null;
  const L = layout(nodes, Math.max(W, 300));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const width = L.width;
  const scrolls = L.width > W + 1;
  return (
    <div ref={ref} className="cg">
      {W > 0 && (
        <div className={`cg__scroll${scrolls ? " is-scroll" : ""}`}>
          <div className="cg__stage" style={{ width, height: L.height, margin: scrolls ? undefined : "0 auto" }}>
            <svg className="cg__wires" width={width} height={L.height} aria-hidden>
              <defs>
                <marker id="cg-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0 0 L8 4 L0 8 Z" fill="#575757" />
                </marker>
              </defs>
              {nodes.map((n) => {
                const p = n.parent ? byId.get(n.parent) : undefined;
                if (!p) return null;
                const a = L.pos[p.id]!;
                const b = L.pos[n.id]!;
                const sx = a.x + L.tileW + 6;
                const sy = a.y + L.tileH * 0.72;
                const tx = b.x - 8;
                const ty = b.y + L.tileH * 0.72;
                const mx = (sx + tx) / 2;
                const cls = p.resolved === "happened" ? "is-yes" : p.resolved === "did not happen" ? "is-no" : "";
                return <path key={n.id} d={`M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`} className={`cg__wire ${cls}`} markerEnd="url(#cg-arrow)" />;
              })}
            </svg>
            {nodes.map((n) => {
              const p = n.parent ? byId.get(n.parent) : undefined;
              if (!p) return null;
              const a = L.pos[p.id]!;
              const b = L.pos[n.id]!;
              return <Rail key={`r-${n.id}`} parent={p} link={links[n.id]} left={a.x + L.tileW + 18} top={b.y + 4} width={b.x - a.x - L.tileW - 36} />;
            })}
            {nodes.map((n, i) => (
              <Tile key={n.id} n={n} i={i} w={L.tileW} h={L.tileH} at={L.pos[n.id]!} sel={selected === n.id && !n.resolved} onPick={onPick} />
            ))}
          </div>
          {ruler && (
            <div style={{ width, margin: scrolls ? undefined : "0 auto" }}>
              <Ruler nodes={nodes} width={width} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A chain in one line: each event a dot with its chance, joined by wires. */
export function MiniChain({ nodes }: { nodes: { id: string; label: string; prob?: number; resolved?: ChainNode["resolved"] }[] }) {
  return (
    <span className="cg-mini">
      {nodes.map((n, i) => (
        <span key={n.id} className="cg-mini__item">
          {i > 0 && <span className="cg-mini__wire" aria-hidden />}
          <span className={`cg-mini__node${n.resolved === "happened" ? " is-yes" : n.resolved === "did not happen" ? " is-no" : ""}`}>
            <i aria-hidden />
            {shortLabel(n.label)}
            <b>{n.resolved ? (n.resolved === "happened" ? "✓" : "✗") : n.prob !== undefined ? fmtPct(n.prob) : ""}</b>
          </span>
        </span>
      ))}
    </span>
  );
}
