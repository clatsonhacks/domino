import type {
  AgentChainView,
  AgentSummary,
  ChainListItem,
  ChainPhase,
  ChainView,
  NodeSource,
  NodeState,
  NodeStatus,
  NodeView,
  ProbabilityFrame,
  TimelineItem,
} from "./types";
import { shortSymbol } from "./format";

/* ------------------------------------------------------------------ */
/* Node state                                                          */
/* ------------------------------------------------------------------ */

/**
 * UI tile state from the API node status. Time-based statuses (pending/open/awaiting) are
 * re-derived from the window against `now`, so tiles open and close on time between polls.
 */
export function nodeState(
  n: { status: NodeStatus; outcome?: boolean; window: { start: string; end: string } },
  now: number,
): NodeState {
  switch (n.status) {
    case "resolved":
      return n.outcome ? "resolved_yes" : "resolved_no";
    case "invalid":
      return "invalid";
    case "needs_review":
      return "needs_review";
    default: {
      const s = Date.parse(n.window.start);
      const e = Date.parse(n.window.end);
      return now < s ? "scheduled" : now < e ? "open" : "awaiting";
    }
  }
}

export const isResolvedState = (s: NodeState) => s === "resolved_yes" || s === "resolved_no";
export const isTerminalState = (s: NodeState) => isResolvedState(s) || s === "invalid";

export const NODE_STATE_LABEL: Record<NodeState, string> = {
  scheduled: "SCHEDULED",
  open: "LIVE",
  awaiting: "RESOLVING",
  resolved_yes: "HAPPENED",
  resolved_no: "DID NOT HAPPEN",
  invalid: "VOID",
  needs_review: "IN REVIEW",
};

/* ------------------------------------------------------------------ */
/* Pips                                                                */
/* ------------------------------------------------------------------ */

export type PipCount = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Domino pips for a probability: round(p * 6), clamped to 0..6. */
export function pipsFor(p: number | undefined | null): PipCount {
  if (p === undefined || p === null || !Number.isFinite(p)) return 0;
  return Math.max(0, Math.min(6, Math.round(p * 6))) as PipCount;
}

/** Standard domino pip layouts on a 3×3 grid (col, row), 0-indexed. */
export const PIP_LAYOUTS: Record<PipCount, [number, number][]> = {
  0: [],
  1: [[1, 1]],
  2: [[0, 0], [2, 2]],
  3: [[0, 0], [1, 1], [2, 2]],
  4: [[0, 0], [2, 0], [0, 2], [2, 2]],
  5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]],
  6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
};

/* ------------------------------------------------------------------ */
/* Probability frames                                                  */
/* ------------------------------------------------------------------ */

/** The consensus frame in force at sequence number `seq` (the last frame at or before it). */
export function frameAt(frames: ProbabilityFrame[] | undefined, seq: number): ProbabilityFrame | undefined {
  if (!frames || frames.length === 0) return undefined;
  let out: ProbabilityFrame | undefined;
  for (const f of frames) {
    if (f.afterSeq === null || f.afterSeq <= seq) out = f;
    else break;
  }
  return out;
}

/** Linear interpolation between two probability maps (keys of `b` win). t is clamped to [0, 1]. */
export function lerpProbabilities(
  a: Record<string, number> | undefined,
  b: Record<string, number>,
  t: number,
): Record<string, number> {
  const k = Math.max(0, Math.min(1, t));
  const out: Record<string, number> = {};
  for (const [id, vb] of Object.entries(b)) {
    const va = a?.[id] ?? vb;
    out[id] = va + (vb - va) * k;
  }
  return out;
}

/** Per-node change between two frames (after − before). */
export function frameDelta(before: Record<string, number> | undefined, after: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, v] of Object.entries(after)) out[id] = v - (before?.[id] ?? v);
  return out;
}

/* ------------------------------------------------------------------ */
/* Chain topology                                                      */
/* ------------------------------------------------------------------ */

/** Hop distance from `fromId` to each of its descendants (fromId itself = 0). */
export function hopsFrom(nodes: { id: string; parent: string | null }[], fromId: string): Record<string, number> {
  const out: Record<string, number> = { [fromId]: 0 };
  let frontier = [fromId];
  let d = 0;
  while (frontier.length) {
    d++;
    const next: string[] = [];
    for (const n of nodes) if (n.parent !== null && frontier.includes(n.parent) && out[n.id] === undefined) {
      out[n.id] = d;
      next.push(n.id);
    }
    frontier = next;
  }
  return out;
}

/** Root-first depth of every node. */
export function depths(nodes: { id: string; parent: string | null }[]): Record<string, number> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: Record<string, number> = {};
  const depth = (id: string, guard = 0): number => {
    if (out[id] !== undefined) return out[id]!;
    const n = byId.get(id);
    const d = !n || n.parent === null || guard > 64 ? 0 : depth(n.parent, guard + 1) + 1;
    out[id] = d;
    return d;
  };
  for (const n of nodes) depth(n.id);
  return out;
}

/* ------------------------------------------------------------------ */
/* Replay: fold the API's view back to any sequence number              */
/* ------------------------------------------------------------------ */

export interface ReplayNode {
  id: string;
  state: NodeState;
  outcome?: boolean;
  resolutionSeq?: number;
  detail?: string;
}

export interface ReplayAgent {
  agentId: string;
  committed: boolean;
  revealed: boolean;
  graded: boolean;
  revealSeq?: number;
}

export interface ReplayState {
  index: number;
  atSeq: number;
  atMs: number;
  isHead: boolean;
  nodes: ReplayNode[];
  probabilities?: Record<string, number>;
  frame?: ProbabilityFrame;
  /** Probabilities shown before the forecasts they come from were public. */
  hindsight: boolean;
  /** Sequence number at which the consensus became public (first reveal), if any. */
  consensusPublicSeq?: number;
  agents: ReplayAgent[];
  committed: number;
  revealed: number;
}

export function revealSeqs(timeline: TimelineItem[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of timeline) if (t.type === "reveal" && t.agentId && out[t.agentId] === undefined) out[t.agentId] = t.seq;
  return out;
}

/**
 * State of the chain as of timeline position `index` (0-based). `now` is used only at the head,
 * where window-based states follow the wall clock; earlier positions use the record's consensus time.
 */
export function replayAt(view: ChainView, index: number, now: number): ReplayState {
  const tl = view.timeline;
  const last = Math.max(0, tl.length - 1);
  const i = Math.max(0, Math.min(last, index));
  const isHead = i >= last;
  const rec = tl[i];
  const atSeq = rec?.seq ?? 0;
  const atMs = isHead ? now : (rec?.tsMs ?? now);

  const nodes: ReplayNode[] = view.nodes.map((n) => {
    if (n.resolutionSeq !== undefined && n.resolutionSeq <= atSeq) {
      return { id: n.id, state: nodeState(n, atMs), outcome: n.outcome, resolutionSeq: n.resolutionSeq, detail: n.detail };
    }
    return { id: n.id, state: nodeState({ status: "pending", window: n.window }, atMs) };
  });

  const reveals = revealSeqs(tl);
  const agents: ReplayAgent[] = view.agents.map((a) => ({
    agentId: a.agentId,
    committed: a.commitSeq <= atSeq,
    revealed: reveals[a.agentId] !== undefined && reveals[a.agentId]! <= atSeq,
    graded: !!a.grade && a.grade.seq <= atSeq,
    revealSeq: reveals[a.agentId],
  }));

  const frame = frameAt(view.consensus?.frames, atSeq);
  const revealValues = Object.values(reveals);
  const consensusPublicSeq =
    view.consensus?.source === "revealed" && revealValues.length ? Math.min(...revealValues) : undefined;
  const hindsight = consensusPublicSeq !== undefined && atSeq < consensusPublicSeq;

  return {
    index: i,
    atSeq,
    atMs,
    isHead,
    nodes,
    probabilities: frame?.probabilities,
    frame,
    hindsight,
    consensusPublicSeq,
    agents,
    committed: agents.filter((a) => a.committed && a.agentId !== "baseline").length,
    revealed: agents.filter((a) => a.revealed && a.agentId !== "baseline").length,
  };
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export const MESSAGE_TONE: Record<string, string> = {
  register: "var(--color-bone-200)",
  commit: "var(--color-fg-300)",
  reveal: "var(--color-amber-400)",
  resolution: "var(--color-yes-400)",
  grade: "var(--color-yes-400)",
  trade: "var(--color-base)",
  payout: "var(--color-review-400)",
  agent: "var(--color-fg-400)",
};

export function messageTone(t: TimelineItem, nodes?: NodeView[]): string {
  if (t.type === "resolution" && t.nodeId && nodes) {
    const n = nodes.find((x) => x.id === t.nodeId);
    if (n?.resolutionSeq === t.seq) {
      if (n.status === "invalid") return "var(--color-void-400)";
      if (n.status === "needs_review") return "var(--color-review-400)";
      return n.outcome ? "var(--color-yes-400)" : "var(--color-no-400)";
    }
    if (/did not happen/.test(t.summary)) return "var(--color-no-400)";
    if (/invalid/.test(t.summary)) return "var(--color-void-400)";
  }
  return MESSAGE_TONE[t.type] ?? "var(--color-fg-400)";
}

/* ------------------------------------------------------------------ */
/* Chain-level labels                                                  */
/* ------------------------------------------------------------------ */

export const PHASE_LABEL: Record<ChainPhase, string> = {
  open: "SEALING",
  sealed: "SEALED",
  resolving: "RESOLVING",
  final: "FINAL",
  graded: "GRADED",
};

export type PhaseGroup = "live" | "upcoming" | "settled";

/** Coarse grouping for the /chains filters. */
export function phaseGroup(c: Pick<ChainListItem, "phase" | "nodes">, now: number): PhaseGroup {
  if (c.phase === "graded" || c.phase === "final") return "settled";
  const anyStarted = c.nodes.some((n) => Date.parse(n.window.start) <= now);
  return anyStarted || c.phase === "resolving" ? "live" : "upcoming";
}

/** Next scheduled event on a chain: a window opening or closing, or the commit deadline. */
export function nextEvent(c: Pick<ChainListItem, "nodes" | "commitDeadline">, now: number): { label: string; atMs: number } | undefined {
  const evts: { label: string; atMs: number }[] = [{ label: "commit deadline", atMs: Date.parse(c.commitDeadline) }];
  for (const n of c.nodes) {
    if (n.status === "resolved" || n.status === "invalid") continue;
    evts.push({ label: `${n.id} opens`, atMs: Date.parse(n.window.start) });
    evts.push({ label: `${n.id} closes`, atMs: Date.parse(n.window.end) });
  }
  return evts.filter((e) => e.atMs > now).sort((a, b) => a.atMs - b.atMs)[0];
}

/* ------------------------------------------------------------------ */
/* Source descriptions                                                 */
/* ------------------------------------------------------------------ */

export function sourceSymbol(s: NodeSource): string {
  switch (s.kind) {
    case "pyth_move":
      return shortSymbol(s.symbol);
    case "kalshi_shift":
      return "KALSHI";
    case "release_value":
      return s.series.split(/\s+/)[0]?.toUpperCase() ?? "RELEASE";
    case "judgment":
      return "JUDGMENT";
  }
}

export function sourceDirection(s: NodeSource): "up" | "down" | undefined {
  return s.kind === "pyth_move" || s.kind === "kalshi_shift" ? s.direction : undefined;
}

/** Short rule, e.g. "≥ +5bp" / "≥ −0.75%". */
export function sourceRule(s: NodeSource): string {
  switch (s.kind) {
    case "pyth_move": {
      const sg = s.direction === "up" ? "+" : "−";
      const t = s.threshold;
      if (t.unit === "pct") return `≥ ${sg}${t.value}%`;
      if (t.unit === "sigma") return `≥ ${sg}${t.value}σ`;
      // abs move: yields are quoted in percent, so 0.05 = 5bp
      if (/InterestRate/i.test(s.symbol)) return `≥ ${sg}${+(t.value * 100).toFixed(2)}bp`;
      return `≥ ${sg}${t.value}`;
    }
    case "kalshi_shift":
      return `≥ ${s.direction === "up" ? "+" : "−"}${s.minChangePp}pp`;
    case "release_value":
      return `${s.comparator} ${s.value}`;
    case "judgment":
      return `${s.resolversRequired} resolvers`;
  }
}

export function windowLabel(w: { start: string; end: string }): string {
  const ms = Date.parse(w.end) - Date.parse(w.start);
  const min = Math.round(ms / 60000);
  return min < 120 ? `${min}m` : `${+(min / 60).toFixed(1)}h`;
}

/* ------------------------------------------------------------------ */
/* Agents                                                              */
/* ------------------------------------------------------------------ */

/** Split skill into node skill (root:* link types) and transmission skill (a->b link types). */
export function splitSkill(byLinkType: AgentSummary["byLinkType"]): {
  node: { n: number; skill: number; mean: number };
  transmission: { n: number; skill: number; mean: number };
} {
  const node = { n: 0, skill: 0, mean: 0 };
  const transmission = { n: 0, skill: 0, mean: 0 };
  for (const [type, v] of Object.entries(byLinkType)) {
    const t = type.startsWith("root:") ? node : transmission;
    t.n += v.n;
    t.skill += v.skill;
  }
  node.mean = node.n ? node.skill / node.n : 0;
  transmission.mean = transmission.n ? transmission.skill / transmission.n : 0;
  return { node, transmission };
}

/** Best link type by mean skill per link (needs at least one scored link). */
export function bestLinkType(byLinkType: AgentSummary["byLinkType"]): { linkType: string; mean: number } | undefined {
  let best: { linkType: string; mean: number } | undefined;
  for (const [linkType, v] of Object.entries(byLinkType)) {
    if (!v.n) continue;
    const mean = v.skill / v.n;
    if (!best || mean > best.mean) best = { linkType, mean };
  }
  return best;
}

/** Cumulative skill series from history, for sparklines. */
export function cumulativeSkill(history: AgentSummary["history"]): number[] {
  let acc = 0;
  return history.map((h) => (acc += h.totalSkill));
}

/** Brier score and sharpness from binned calibration (approximate: uses bin means). */
export function calibrationStats(bins: AgentSummary["calibration"]): { n: number; brier: number; sharpness: number } {
  let n = 0;
  let brier = 0;
  let sharp = 0;
  for (const b of bins) {
    n += b.n;
    // E[(p - y)^2] within a bin ≈ (p - rate)^2 + rate(1 - rate)
    brier += b.n * ((b.meanPredicted - b.observedRate) ** 2 + b.observedRate * (1 - b.observedRate));
    sharp += b.n * Math.abs(b.meanPredicted - 0.5);
  }
  return { n, brier: n ? brier / n : 0, sharpness: n ? sharp / n : 0 };
}

/** Wilson score interval for a binomial rate. */
export function wilson(k: number, n: number, z = 1.645): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** An agent's per-node probability (root.p or the realised-path conditional). */
export function agentNodeProb(a: AgentChainView, nodeId: string, parentId: string | null): { p?: number; pGivenParent?: number; pGivenNotParent?: number } {
  if (!a.forecast) return {};
  if (parentId === null) return { p: a.forecast.root.p };
  const l = a.forecast.links[nodeId];
  return l ? { pGivenParent: l.pGivenParent, pGivenNotParent: l.pGivenNotParent } : {};
}

/** Log-odds mean (the revealed-mean definition used by the agents package). */
export function logOddsMean(ps: number[], eps = 1e-4): number | undefined {
  if (!ps.length) return undefined;
  const c = (p: number) => Math.min(1 - eps, Math.max(eps, p));
  const m = ps.reduce((s, p) => s + Math.log(c(p) / (1 - c(p))), 0) / ps.length;
  return 1 / (1 + Math.exp(-m));
}
