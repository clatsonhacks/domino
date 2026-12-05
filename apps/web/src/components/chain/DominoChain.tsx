"use client";

import { hierarchy, tree } from "d3-hierarchy";
import { linkHorizontal } from "d3-shape";
import { motion, useAnimate } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { agentHue } from "@/lib/avatar";
import { cn } from "@/lib/cn";
import { sourceDirection, sourceSymbol, type ReplayState } from "@/lib/derive";
import { fmtProb, fmtTime } from "@/lib/format";
import { useWidth } from "@/lib/hooks";
import { ease, topple } from "@/lib/motion";
import type { AgentChainView, ChainView, NodeState, NodeView } from "@/lib/types";
import { Lock } from "../primitives/Glyphs";
import { ProbabilityBar, type BarTick } from "../primitives/ProbabilityBar";
import { Tip } from "../primitives/Tooltip";
import { useAnnouncer } from "../shell/announcer";
import { DominoTile } from "./DominoTile";
import { useToppleSequencer, type Pulse } from "./useToppleSequencer";

export type ChainVariant = "hero" | "full";

interface Layout {
  w: number;
  h: number;
  width: number;
  height: number;
  rowGap: number;
  pos: Record<string, { x: number; y: number; depth: number }>;
  scroll: boolean;
}

const RULER_H = 64;

function computeLayout(nodes: NodeView[], containerW: number, variant: ChainVariant): Layout {
  const maxW = variant === "hero" ? 132 : 112;
  const minW = 64;
  const root = nodes.find((n) => n.parent === null) ?? nodes[0];
  type T = { id: string; children: T[] };
  const byParent = new Map<string | null, NodeView[]>();
  for (const n of nodes) byParent.set(n.parent, [...(byParent.get(n.parent) ?? []), n]);
  const build = (n: NodeView): T => ({ id: n.id, children: (byParent.get(n.id) ?? []).map(build) });
  const data = root ? build(root) : { id: "", children: [] };
  const hroot = hierarchy<T>(data, (d) => d.children);
  const D = (hroot.height ?? 0) + 1;

  const usable = Math.max(0, containerW);
  // Each tile needs 2w in front of it to fall into (rails and a tail after the last tile),
  // so a fallen domino never covers the next one: D·w + (D−1)·rail + 2w with rail ≥ 2w + 16.
  let w = Math.floor((usable - 16 * (D - 1)) / Math.max(1, 3 * D));
  w = Math.max(minW, Math.min(maxW, w));
  const hh = w * 2;
  const rowGap = 28;
  const minRail = 2 * w + 16;
  const rail = D > 1 ? Math.max(minRail, (usable - D * w - 2 * w) / (D - 1)) : 0;
  const width = D * w + (D - 1) * rail + 2 * w;
  const scroll = width > usable + 1;

  // d3 tree for breadth placement (y), depth gives x.
  tree<T>().nodeSize([1, 1])(hroot);
  const xs = hroot.descendants().map((d) => d.x ?? 0);
  const minX = Math.min(...xs);
  const pos: Layout["pos"] = {};
  for (const d of hroot.descendants()) {
    const breadth = (d.x ?? 0) - minX;
    pos[d.data.id] = { x: d.depth * (w + rail), y: breadth * (hh + rowGap), depth: d.depth };
  }
  const rows = Math.max(1, Math.round(Math.max(...xs) - minX) + 1);
  return { w, h: hh, width: Math.max(width, usable), height: rows * hh + (rows - 1) * rowGap, rowGap, pos, scroll };
}

export interface DominoChainProps {
  view: ChainView;
  replay: ReplayState;
  variant: ChainVariant;
  now: number;
  animate: boolean;
  reduceMotion: boolean;
  selectedNodeId?: string;
  onSelectNode?(id: string): void;
  highlightAgent?: string;
  onHighlightAgent?(id: string | undefined): void;
  showRuler?: boolean;
  /** Called when a played resolution finishes (desk panel re-decide cue). */
  onToppleComplete?(e: { nodeId: string; outcome: boolean; deltas: Record<string, number> }): void;
}

export function DominoChain(props: DominoChainProps) {
  const { view, replay, variant, now } = props;
  const [ref, cw] = useWidth<HTMLDivElement>();
  const layout = useMemo(() => computeLayout(view.nodes, cw, variant), [view.nodes, cw, variant]);
  const announce = useAnnouncer((s) => s.announce);
  const [stageScope, animateStage] = useAnimate<HTMLDivElement>();
  const tileRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const seq = useToppleSequencer({
    nodes: replay.nodes,
    topology: view.nodes,
    frames: view.consensus?.frames,
    probabilities: replay.probabilities,
    animate: props.animate && cw > 0,
    reduceMotion: props.reduceMotion,
  });

  // Live region + desk cue after each played resolution.
  const onDone = props.onToppleComplete;
  useEffect(() => {
    const e = seq.lastCompleted;
    if (!e) return;
    const node = view.nodes.find((n) => n.id === e.nodeId);
    const moves = Object.entries(e.deltas)
      .map(([id, d]) => {
        const p = seq.probabilities?.[id];
        const n = view.nodes.find((x) => x.id === id);
        return n && p !== undefined ? `${sourceSymbol(n.source)} now ${Math.round(p * 100)} percent, ${d > 0 ? "up" : "down"} ${Math.abs(Math.round(d * 100))} points` : "";
      })
      .filter(Boolean)
      .slice(0, 2)
      .join(". ");
    if (node) announce(`${sourceSymbol(node.source)} resolved ${e.outcome ? "yes" : "no"}. ${moves}`);
    onDone?.(e);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq.lastCompleted?.key]);

  const onImpact = () => {
    if (props.reduceMotion || !stageScope.current) return;
    void animateStage(stageScope.current, { x: [0, -2, 2, -1, 0] }, { duration: 0.16 });
  };

  const order = view.nodes.map((n) => n.id);
  const focusTile = (i: number) => {
    const id = order[(i + order.length) % order.length];
    if (id) {
      tileRefs.current[id]?.focus();
      props.onSelectNode?.(id);
    }
  };

  const revealedAgents = view.agents.filter((a) => a.revealed && replay.agents.find((r) => r.agentId === a.agentId)?.revealed);
  const sealedAgents = view.agents.filter((a) => a.agentId !== "baseline" && replay.agents.find((r) => r.agentId === a.agentId)?.committed && !revealedAgents.includes(a));
  const showProbs = !!seq.probabilities;
  const stageH = layout.height + (props.showRuler === false ? 0 : RULER_H + 24);

  return (
    <div ref={ref} className="relative w-full">
      <div className={cn("relative", layout.scroll && "overflow-x-auto pb-2 [mask-image:linear-gradient(90deg,transparent,#000_16px,#000_calc(100%-16px),transparent)]")}>
        <div
          ref={stageScope}
          role="group"
          aria-label={`Chain ${view.chainId}, ${view.nodes.length} nodes`}
          className="relative"
          style={{ width: cw ? layout.width : "100%", height: stageH, minHeight: 200 }}
        >
          {cw > 0 && (
            <>
              <Spines view={view} layout={layout} pulses={seq.pulses} states={seq.states} reduceMotion={props.reduceMotion} />
              {view.nodes.map((n) => {
                const p = layout.pos[n.id];
                if (!p || n.parent === null) return null;
                const pp = layout.pos[n.parent];
                if (!pp) return null;
                return (
                  <div key={`rail-${n.id}`} className="absolute" style={{ left: pp.x + layout.w + 12, top: p.y + 2, width: p.x - pp.x - layout.w - 24, height: layout.w - 18 }}>
                    <LinkRail
                      view={view}
                      child={n}
                      parentState={seq.states[n.parent]}
                      revealed={revealedAgents}
                      sealedCount={sealedAgents.length}
                      showValues={showProbs}
                      highlightAgent={props.highlightAgent}
                      onTick={(id) => props.onHighlightAgent?.(props.highlightAgent === id ? undefined : id)}
                      pulsing={seq.pulses.some((x) => x.childId === n.id)}
                      compact={variant === "hero" && layout.w < 100}
                    />
                  </div>
                );
              })}
              {view.nodes.map((n, i) => {
                const p = layout.pos[n.id];
                if (!p) return null;
                const st = seq.states[n.id] ?? "scheduled";
                return (
                  <motion.div
                    key={n.id}
                    className="absolute"
                    style={{ left: p.x, top: p.y }}
                    initial={props.reduceMotion ? false : { y: -24, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 380, damping: 30, delay: i * 0.08 }}
                  >
                    <DominoTile
                      node={n}
                      state={st}
                      width={layout.w}
                      probability={seq.probabilities?.[n.id]}
                      sealed={!showProbs}
                      delta={seq.deltas[n.id]}
                      selected={props.selectedNodeId === n.id}
                      now={replay.isHead ? now : replay.atMs}
                      resolutionSeq={replay.nodes.find((r) => r.id === n.id)?.resolutionSeq}
                      motionMode={seq.motionFor(n.id)}
                      reduceMotion={props.reduceMotion}
                      onSelect={() => props.onSelectNode?.(n.id)}
                      onImpact={onImpact}
                      tabIndex={props.selectedNodeId ? (props.selectedNodeId === n.id ? 0 : -1) : i === 0 ? 0 : -1}
                      buttonRef={(el) => {
                        tileRefs.current[n.id] = el;
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                          e.preventDefault();
                          focusTile(i + 1);
                        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                          e.preventDefault();
                          focusTile(i - 1);
                        }
                      }}
                    />
                  </motion.div>
                );
              })}
              {props.showRuler !== false && (
                <WindowRuler view={view} layout={layout} states={seq.states} now={replay.isHead ? now : replay.atMs} isHead={replay.isHead} />
              )}
            </>
          )}
          {cw === 0 && <StageSkeleton count={view.nodes.length} />}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function bezier(s: [number, number], t: [number, number], k: number): [number, number] {
  const mx = (s[0] + t[0]) / 2;
  const c1: [number, number] = [mx, s[1]];
  const c2: [number, number] = [mx, t[1]];
  const u = 1 - k;
  const x = u ** 3 * s[0] + 3 * u * u * k * c1[0] + 3 * u * k * k * c2[0] + k ** 3 * t[0];
  const y = u ** 3 * s[1] + 3 * u * u * k * c1[1] + 3 * u * k * k * c2[1] + k ** 3 * t[1];
  return [x, y];
}

function Spines({ view, layout, pulses, states, reduceMotion }: { view: ChainView; layout: Layout; pulses: Pulse[]; states: Record<string, NodeState>; reduceMotion: boolean }) {
  const link = linkHorizontal<{ source: [number, number]; target: [number, number] }, [number, number]>()
    .source((d) => d.source)
    .target((d) => d.target);
  const spineY = (y: number) => y + layout.w - 8;
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 overflow-visible" width={layout.width} height={layout.height}>
      <defs>
        <marker id="spine-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0 L8 4 L0 8 Z" fill="var(--color-line-600)" />
        </marker>
        <linearGradient id="pulse-trail" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#ffb224" stopOpacity="0" />
          <stop offset="1" stopColor="#ffb224" stopOpacity="1" />
        </linearGradient>
      </defs>
      {view.nodes.map((n) => {
        if (n.parent === null) return null;
        const p = layout.pos[n.id];
        const pp = layout.pos[n.parent];
        if (!p || !pp) return null;
        const s: [number, number] = [pp.x + layout.w + 4, spineY(pp.y)];
        const t: [number, number] = [p.x - 6, spineY(p.y)];
        const parentVoid = states[n.parent] === "invalid";
        const pulse = pulses.find((x) => x.childId === n.id);
        const d = link({ source: s, target: t }) ?? "";
        return (
          <g key={n.id}>
            <path d={d} fill="none" stroke="var(--color-line-600)" strokeWidth={1.5} strokeDasharray={parentVoid ? "4 4" : undefined} markerEnd="url(#spine-arrow)" />
            {pulse && !reduceMotion && (
              <g key={pulse.key}>
                <motion.path
                  d={d}
                  fill="none"
                  stroke="var(--color-amber-400)"
                  strokeWidth={2}
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: [0, 1, 1], opacity: [pulse.strength, pulse.strength, 0] }}
                  transition={{ delay: pulse.delayMs / 1000, duration: (topple.hopMs + 500) / 1000, times: [0, 0.5, 1], ease: ease.outExpo }}
                />
                <motion.circle
                  r={3}
                  fill="var(--color-amber-400)"
                  style={{ filter: "drop-shadow(0 0 6px #ffb224)" }}
                  initial={{ opacity: 0, cx: s[0], cy: s[1] }}
                  animate={{
                    opacity: [0, 1, 1, 0],
                    cx: Array.from({ length: 12 }, (_, i) => bezier(s, t, i / 11)[0]),
                    cy: Array.from({ length: 12 }, (_, i) => bezier(s, t, i / 11)[1]),
                  }}
                  transition={{ delay: pulse.delayMs / 1000, duration: topple.hopMs / 1000, ease: ease.outExpo }}
                />
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------------------------------------------ */

function LinkRail({
  view,
  child,
  parentState,
  revealed,
  sealedCount,
  showValues,
  highlightAgent,
  onTick,
  pulsing,
  compact,
}: {
  view: ChainView;
  child: NodeView;
  parentState?: NodeState;
  revealed: AgentChainView[];
  sealedCount: number;
  showValues: boolean;
  highlightAgent?: string;
  onTick(id: string): void;
  pulsing: boolean;
  compact: boolean;
}) {
  const parent = view.nodes.find((n) => n.id === child.parent);
  const c = view.consensus?.forecast.links[child.id];
  const baseline = view.agents.find((a) => a.agentId === "baseline" && revealed.includes(a))?.forecast?.links[child.id];
  const psym = parent ? sourceSymbol(parent.source) : "PARENT";
  const pdir = parent ? sourceDirection(parent.source) : undefined;
  const parentYes = parentState === "resolved_yes";
  const parentNo = parentState === "resolved_no";
  const parentVoid = parentState === "invalid";
  const upperTone = parentVoid ? "dimmed" : parentYes ? "taken" : parentNo ? "dimmed" : "neutral";
  const lowerTone = parentVoid ? "dimmed" : parentNo ? "taken" : parentYes ? "dimmed" : "neutral";
  const agents = revealed.filter((a) => a.agentId !== "baseline");
  const ticks = (k: "pGivenParent" | "pGivenNotParent"): BarTick[] =>
    agents
      .map((a) => ({ a, v: a.forecast?.links[child.id]?.[k] }))
      .filter((x): x is { a: AgentChainView; v: number } => x.v !== undefined)
      .map(({ a, v }) => ({ id: a.agentId, hue: agentHue(a.agentId), value: v, label: `${a.name}: ${fmtProb(v)}`, dim: !!highlightAgent && highlightAgent !== a.agentId }));
  const delta = c ? Math.abs(c.pGivenParent - c.pGivenNotParent) : undefined;
  const weak = delta !== undefined && delta < 0.05;
  const csym = sourceSymbol(child.source);
  const formula =
    c && parent
      ? `P(${csym}) = P(${psym})·P(${csym}|${psym}) + (1−P(${psym}))·P(${csym}|¬${psym}) with P(${csym}|${psym}) = ${fmtProb(c.pGivenParent)}, P(${csym}|¬${psym}) = ${fmtProb(c.pGivenNotParent)}`
      : undefined;

  const lane = (label: string, v: number | undefined, tone: "neutral" | "taken" | "dimmed", k: "pGivenParent" | "pGivenNotParent", base?: number) => (
    <Tip content={formula ? <span className="flex flex-col gap-1"><span>{`P(${csym} | ${k === "pGivenParent" ? "" : "¬"}${psym}) = ${fmtProb(v)}`}</span><span className="text-fg-400">{formula}</span></span> : undefined}>
      <div className={cn("flex flex-col", tone === "dimmed" && "opacity-60")} tabIndex={-1}>
        <div className="flex items-baseline justify-between gap-2">
          <span className={cn("slug", tone === "taken" ? "text-amber-400" : "text-fg-400", tone === "dimmed" && "line-through decoration-fg-500")}>{label}</span>
          <span className={cn("data-sm", tone === "taken" ? "text-fg-100" : "text-fg-300")}>{showValues ? fmtProb(v) : "▒▒▒▒"}</span>
        </div>
        <ProbabilityBar value={showValues ? v : undefined} baseline={showValues ? base : undefined} ticks={showValues ? ticks(k) : undefined} tone={tone} size="md" onTick={onTick} />
      </div>
    </Tip>
  );

  return (
    <div className={cn("relative flex h-full flex-col justify-start gap-1.5 rounded-[var(--radius-sm)] px-1 transition-colors", pulsing && "bg-amber-900/25")}>
      {lane(`IF ${psym} ${pdir ? pdir.toUpperCase() : ""}`.trim(), c?.pGivenParent, upperTone, "pGivenParent", baseline?.pGivenParent)}
      {lane("IF NOT", c?.pGivenNotParent, lowerTone, "pGivenNotParent", baseline?.pGivenNotParent)}
      <div className="flex items-center justify-between gap-2">
        {parentVoid ? (
          <span className="slug text-fg-400">UNGRADABLE · PARENT VOID</span>
        ) : showValues && delta !== undefined ? (
          <span className={cn("data-sm", weak ? "text-fg-400" : "text-fg-300")}>
            <span className="mr-1 inline-block align-middle" style={{ borderRight: `${1 + Math.min(2, delta * 4)}px solid ${weak ? "var(--color-fg-500)" : "var(--color-bone-400)"}`, height: 10 }} />
            Δ {fmtProb(delta)} {weak && <span className="slug">weak link</span>}
          </span>
        ) : (
          <span />
        )}
        {!compact && (
          <span className="flex items-center gap-1 slug text-fg-400">
            {sealedCount > 0 ? (
              <>
                <Lock size={10} /> {sealedCount} sealed
              </>
            ) : agents.length > 0 ? (
              `${agents.length} revealed`
            ) : null}
          </span>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function WindowRuler({ view, layout, states, now, isHead }: { view: ChainView; layout: Layout; states: Record<string, NodeState>; now: number; isHead: boolean }) {
  const starts = view.nodes.map((n) => Date.parse(n.window.start));
  const ends = view.nodes.map((n) => Date.parse(n.window.end));
  const lo = Math.min(...starts);
  const hi = Math.max(...ends);
  const pad = (hi - lo) * 0.02;
  const d0 = lo - pad;
  const d1 = hi + pad;
  const x = (t: number) => ((t - d0) / (d1 - d0)) * layout.width;
  const top = layout.height + 24;
  const barY = top + 26;
  const showNow = now >= d0 && now <= d1;
  const tone: Record<NodeState, string> = {
    scheduled: "var(--color-line-600)",
    open: "var(--color-amber-400)",
    awaiting: "var(--color-amber-400)",
    resolved_yes: "var(--color-yes-400)",
    resolved_no: "var(--color-no-400)",
    invalid: "var(--color-void-400)",
    needs_review: "var(--color-review-400)",
  };
  return (
    <svg className="absolute left-0 overflow-visible" style={{ top: 0 }} width={layout.width} height={top + RULER_H} role="img" aria-label="Window ruler: each node's time window">
      <defs>
        <pattern id="ruler-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="3" height="6" fill="#8b909955" />
        </pattern>
      </defs>
      <line x1={0} x2={layout.width} y1={barY + 4} y2={barY + 4} stroke="var(--color-line-700)" />
      {view.nodes.map((n) => {
        const p = layout.pos[n.id];
        const s = x(Date.parse(n.window.start));
        const e = x(Date.parse(n.window.end));
        const st = states[n.id] ?? "scheduled";
        const fallen = st === "resolved_yes";
        const tileCx = p ? p.x + (fallen ? layout.w + layout.h / 2 : layout.w / 2) : 0;
        const tileBottom = p ? p.y + layout.h + 4 : 0;
        return (
          <g key={n.id}>
            {p && <path d={`M${tileCx},${tileBottom} V${top + 6} L${(s + e) / 2},${barY - 4}`} fill="none" stroke="var(--color-line-700)" strokeDasharray="2 3" />}
            <rect x={s + 1} y={barY} width={Math.max(2, e - s - 2)} height={8} rx={2} fill={st === "invalid" ? "url(#ruler-hatch)" : tone[st]} opacity={st === "scheduled" ? 1 : 0.9} />
            <text x={s + 2} y={barY + 22} className="micro" fill="var(--color-fg-400)" style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}>
              {fmtTime(n.window.start)}
            </text>
          </g>
        );
      })}
      <text x={Math.max(0, x(hi) - 2)} y={barY + 22} textAnchor="end" fill="var(--color-fg-400)" style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}>
        {fmtTime(hi)}
      </text>
      {showNow && (
        <g>
          <line x1={x(now)} x2={x(now)} y1={top} y2={barY + 12} stroke="var(--color-amber-400)" strokeWidth={1} />
          <rect x={x(now) - 1} y={top - 13} width={isHead ? 70 : 80} height={13} rx={2} fill="var(--color-amber-400)" />
          <text x={x(now) + 3} y={top - 3} fill="var(--color-ink-900)" style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, fontWeight: 600, letterSpacing: "0.06em" }}>
            {isHead ? "NOW" : "AT"} {fmtTime(now, true)}
          </text>
        </g>
      )}
    </svg>
  );
}

export function StageSkeleton({ count = 4, w = 112 }: { count?: number; w?: number }) {
  return (
    <div className="flex items-start gap-[clamp(48px,10vw,200px)]" aria-busy="true" aria-label="Loading chain">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="skeleton block rounded-[var(--radius-tile)] opacity-30" style={{ width: w, height: w * 2, background: undefined }} />
      ))}
    </div>
  );
}
