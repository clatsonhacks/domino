import {
  currentProbabilities,
  validateForecast,
  type ChainForecast,
  type ChainNode,
  type ChainSpec,
  type Outcomes,
} from "@domino/core";
import { DEFAULT_INSTRUMENTS, type InstrumentMap, type InstrumentSpec, type RiskLimits } from "./config.js";

/**
 * The trading agent's decision policy. Pure: same inputs, same decision.
 *
 * The instrument is HBAR exposure against USDC on SaucerSwap, measured as a signed deviation
 * from a neutral book in USD (+ = overweight HBAR, - = underweight / holding USDC instead).
 *
 * For the target node the policy compares the consensus probability P (propagated through the
 * chain from whatever has resolved) with the baseline probability Q (market-implied or historical
 * base rate, propagated the same way). The node is a binary event, so the full-Kelly fraction for
 * backing it is (P - Q) / (1 - Q), and for fading it (Q - P) / Q. The position is a fraction of
 * that (fractional Kelly), capped, and signed by which way HBAR moves if the event happens.
 */

export interface PositionState {
  /** Signed HBAR exposure vs neutral, USD. */
  exposureUsd: number;
  /** Today's P&L (realised + mark-to-market), USD. */
  dailyPnlUsd: number;
}

export interface PolicyInput {
  spec: ChainSpec;
  /** Pooled consensus forecast (RoundResult.consensus). */
  consensus: ChainForecast;
  /** Baseline forecast (RoundResult.baseline): market-implied odds or historical base rates. */
  baseline: ChainForecast;
  /** Per-parameter disagreement (RoundResult.disagreement). Missing = unknown = too high. */
  disagreement?: Record<string, number>;
  /** Resolved nodes from the ledger. */
  outcomes: Outcomes;
  /** Resolutions that could not be applied (invalid prints, pending review). */
  unresolved?: { nodeId: string; reason: string }[];
  now: Date;
  position: PositionState;
  limits: RiskLimits;
  instruments?: InstrumentMap;
  /** Force a particular target node (must be tradable). */
  targetNodeId?: string;
}

export type DecisionCode =
  // abstain / no-trade reasons
  | "kill_switch"
  | "invalid_forecast"
  | "no_tradable_node"
  | "target_resolved"
  | "window_open"
  | "upstream_invalid"
  | "high_disagreement"
  | "low_edge"
  | "too_close_to_window"
  | "daily_loss_limit"
  | "hold"
  // trades
  | "enter"
  | "increase"
  | "reduce"
  | "exit"
  | "flip";

export interface TradeDecision {
  /** buy = buy HBAR with USDC; sell = sell HBAR for USDC. */
  action: "buy" | "sell" | "abstain";
  code: DecisionCode;
  /** One sentence explaining the decision. */
  reason: string;
  chainId: string;
  /** Node whose window the position targets (null if the chain has none). */
  nodeId: string | null;
  /** Consensus probability of the target node now (after upstream resolutions). */
  probability: number | null;
  /** Baseline probability of the target node now. */
  marketProbability: number | null;
  /** probability - marketProbability. */
  edge: number | null;
  /** Full-Kelly fraction before scaling and caps. */
  kelly: number | null;
  currentExposureUsd: number;
  targetExposureUsd: number;
  /** Absolute trade notional in USD (0 when abstaining). */
  sizeUsd: number;
  /** True when limits only allow trades that shrink the position. */
  reduceOnly: boolean;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const pp = (x: number) => `${(x * 100).toFixed(1)}pp`;
const usd = (x: number) => `$${Math.abs(x).toFixed(2)}`;
const EPS = 1e-9;

interface Target {
  node: ChainNode;
  inst: InstrumentSpec;
  /** +1 if the event is an up move, -1 if down. */
  direction: 1 | -1;
}

function instrumentFor(node: ChainNode, instruments: InstrumentMap): InstrumentSpec | undefined {
  return node.source.kind === "pyth_move" ? instruments[node.source.symbol] : undefined;
}

function toTarget(node: ChainNode, inst: InstrumentSpec): Target {
  const dir = node.source.kind === "pyth_move" && node.source.direction === "down" ? -1 : 1;
  return { node, inst, direction: dir };
}

/**
 * Pick the node the position is built for: the earliest still-open tradable node, preferring
 * direct HBAR nodes over proxies. If every tradable node is done, return the last one so the
 * caller can exit.
 */
export function pickTarget(
  spec: ChainSpec,
  outcomes: Outcomes,
  nowMs: number,
  instruments: InstrumentMap = DEFAULT_INSTRUMENTS,
  targetNodeId?: string,
): Target | null {
  const tradable = spec.nodes
    .map((n) => ({ n, inst: instrumentFor(n, instruments) }))
    .filter((x): x is { n: ChainNode; inst: InstrumentSpec } => x.inst !== undefined);
  if (targetNodeId !== undefined) {
    const t = tradable.find((x) => x.n.id === targetNodeId);
    return t ? toTarget(t.n, t.inst) : null;
  }
  if (tradable.length === 0) return null;
  const open = tradable.filter((x) => outcomes[x.n.id] === undefined && Date.parse(x.n.window.end) > nowMs);
  const byStart = (a: { n: ChainNode }, b: { n: ChainNode }) => Date.parse(a.n.window.start) - Date.parse(b.n.window.start);
  const direct = open.filter((x) => x.inst.direct).sort(byStart);
  const proxy = open.filter((x) => !x.inst.direct).sort(byStart);
  const pick = direct[0] ?? proxy[0];
  if (pick) return toTarget(pick.n, pick.inst);
  const last = [...tradable].sort((a, b) => Date.parse(b.n.window.end) - Date.parse(a.n.window.end))[0]!;
  return toTarget(last.n, last.inst);
}

/** Ancestors of a node, nearest first. */
export function ancestors(spec: ChainSpec, nodeId: string): ChainNode[] {
  const byId = new Map(spec.nodes.map((n) => [n.id, n]));
  const out: ChainNode[] = [];
  let cur = byId.get(nodeId)?.parent ?? null;
  while (cur !== null) {
    const n = byId.get(cur);
    if (!n) break;
    out.push(n);
    cur = n.parent;
  }
  return out;
}

/**
 * Nodes whose forecast parameters still feed P(target): the target and its ancestors up to (not
 * including) the nearest resolved ancestor. Once a node resolves, everything above it stops mattering.
 */
export function liveDependencies(spec: ChainSpec, targetId: string, outcomes: Outcomes): string[] {
  const out = [targetId];
  for (const a of ancestors(spec, targetId)) {
    if (outcomes[a.id] !== undefined) break;
    out.push(a.id);
  }
  return out;
}

/** Full-Kelly fraction for a binary event with our probability p against price q. */
export function kellyFraction(p: number, q: number): number {
  if (!(q > 0 && q < 1)) return 0;
  return p > q ? (p - q) / (1 - q) : p < q ? (q - p) / q : 0;
}

/**
 * Target exposure (USD, signed) for an edge on a node: fractional Kelly scaled by |beta|,
 * capped by maxKellyBet * bankroll and by maxPositionUsd.
 */
export function kellyExposure(p: number, q: number, target: Pick<Target, "direction" | "inst">, limits: RiskLimits): number {
  const k = kellyFraction(p, q);
  const frac = Math.min(limits.maxKellyBet, limits.kellyFraction * k * Math.abs(target.inst.beta));
  const size = Math.min(limits.maxPositionUsd, frac * limits.bankrollUsd);
  const side = Math.sign(p - q) * target.direction * Math.sign(target.inst.beta);
  return side * size;
}

/** Restrict a desired exposure to one that only shrinks the current position. */
export function reduceOnly(current: number, desired: number): number {
  if (Math.abs(current) < EPS) return 0;
  if (Math.sign(desired) !== Math.sign(current)) return 0;
  return Math.abs(desired) < Math.abs(current) ? desired : current;
}

function classify(current: number, next: number): DecisionCode {
  if (Math.abs(current) < EPS) return "enter";
  if (Math.abs(next) < EPS) return "exit";
  if (Math.sign(next) !== Math.sign(current)) return "flip";
  return Math.abs(next) > Math.abs(current) ? "increase" : "reduce";
}

const clampAbs = (x: number, cap: number) => Math.max(-cap, Math.min(cap, x));

/** Decide what to do now. Every branch returns a one-sentence reason. */
export function decide(input: PolicyInput): TradeDecision {
  const { spec, consensus, baseline, outcomes, limits } = input;
  const instruments = input.instruments ?? DEFAULT_INSTRUMENTS;
  const nowMs = input.now.getTime();
  const cur = input.position.exposureUsd;

  const base: TradeDecision = {
    action: "abstain",
    code: "hold",
    reason: "",
    chainId: spec.id,
    nodeId: null,
    probability: null,
    marketProbability: null,
    edge: null,
    kelly: null,
    currentExposureUsd: cur,
    targetExposureUsd: cur,
    sizeUsd: 0,
    reduceOnly: false,
  };
  const abstain = (code: DecisionCode, reason: string, extra: Partial<TradeDecision> = {}): TradeDecision => ({
    ...base,
    ...extra,
    action: "abstain",
    code,
    reason,
    targetExposureUsd: cur,
    sizeUsd: 0,
  });

  if (limits.killSwitch) return abstain("kill_switch", "Kill switch is on, so the trader places no transactions at all.");

  const errs = [
    ...validateForecast(spec, consensus).map((e) => `consensus: ${e}`),
    ...validateForecast(spec, baseline).map((e) => `baseline: ${e}`),
  ];
  if (errs.length > 0) return abstain("invalid_forecast", `The forecast does not match the chain spec (${errs[0]}), so nothing is traded.`);

  const target = pickTarget(spec, outcomes, nowMs, instruments, input.targetNodeId);
  if (!target) {
    if (Math.abs(cur) >= limits.minTradeUsd) {
      return trade(base, cur, 0, limits, "exit", `${input.targetNodeId ? `node ${input.targetNodeId} is not` : "no node in this chain is"} tradable, so the leftover position is closed`);
    }
    return abstain(
      "no_tradable_node",
      `${input.targetNodeId ? `Node ${input.targetNodeId} is not` : "No node in this chain is"} an HBAR or BTC move, so the chain is informational and nothing is traded.`,
    );
  }

  const node = target.node;
  const start = Date.parse(node.window.start);
  const end = Date.parse(node.window.end);
  const withNode = { ...base, nodeId: node.id };

  // Target finished: flatten.
  if (outcomes[node.id] !== undefined || nowMs >= end) {
    const how = outcomes[node.id] !== undefined ? `resolved ${outcomes[node.id] ? "yes" : "no"}` : "window has closed";
    if (Math.abs(cur) >= limits.minTradeUsd) return trade(withNode, cur, 0, limits, "exit", `${node.id} ${how}, so the position it was built for is closed`);
    return abstain("target_resolved", `${node.id} ${how} and the book is flat, so there is nothing left to trade on this chain.`, withNode);
  }

  const probs = currentProbabilities(spec, consensus, outcomes);
  const mkt = currentProbabilities(spec, baseline, outcomes);
  const p = probs[node.id]!;
  const q = mkt[node.id]!;
  const edge = p - q;
  const k = kellyFraction(p, q);
  const withP: TradeDecision = { ...withNode, probability: p, marketProbability: q, edge, kelly: k };

  if (nowMs >= start) {
    return abstain("window_open", `The ${node.id} window is in progress, so the position is held until it closes.`, withP);
  }

  // Reasons that remove the edge entirely: desired exposure becomes zero.
  let flat: { code: DecisionCode; why: string } | null = null;

  const deps = liveDependencies(spec, node.id, outcomes);
  const invalid = new Map((input.unresolved ?? []).map((u) => [u.nodeId, u.reason]));
  for (const a of ancestors(spec, node.id)) {
    if (outcomes[a.id] !== undefined) break;
    const overdue = Date.parse(a.window.end) + limits.unresolvedGraceSec * 1000 <= nowMs;
    if (invalid.has(a.id) || overdue) {
      const why = invalid.get(a.id) ?? `no resolution ${Math.round((nowMs - Date.parse(a.window.end)) / 60000)} min after its window closed`;
      flat = { code: "upstream_invalid", why: `upstream node ${a.id} could not be resolved (${why}), so P(${node.id}) cannot be trusted` };
      break;
    }
  }

  if (!flat) {
    let worst: { id: string; d: number } | null = null;
    for (const id of deps) {
      const d = input.disagreement?.[id] ?? Number.POSITIVE_INFINITY;
      if (!worst || d > worst.d) worst = { id, d };
    }
    if (worst && worst.d > limits.maxDisagreement) {
      flat = {
        code: "high_disagreement",
        why: Number.isFinite(worst.d)
          ? `agents disagree on ${worst.id} (spread ${worst.d.toFixed(2)} > ${limits.maxDisagreement.toFixed(2)})`
          : `agent disagreement on ${worst.id} is unknown (fewer than two forecasts)`,
      };
    }
  }

  if (!flat && Math.abs(edge) < limits.minEdge) {
    flat = {
      code: "low_edge",
      why: `consensus P(${node.id}) ${pct(p)} is within ${pp(limits.minEdge)} of the baseline ${pct(q)} (edge ${pp(edge)})`,
    };
  }

  let desired = flat ? 0 : kellyExposure(p, q, target, limits);

  // Reasons that only allow shrinking the position.
  let ro: { code: DecisionCode; why: string } | null = null;
  const leadSec = (start - nowMs) / 1000;
  if (leadSec < limits.minTimeBeforeWindowSec) {
    ro = {
      code: "too_close_to_window",
      why: `${node.id} opens in ${Math.max(0, Math.round(leadSec / 60))} min, inside the ${Math.round(limits.minTimeBeforeWindowSec / 60)} min no-new-risk buffer`,
    };
  } else if (input.position.dailyPnlUsd <= -limits.dailyLossLimitUsd) {
    ro = { code: "daily_loss_limit", why: `today's P&L ${usd(input.position.dailyPnlUsd)} loss has hit the ${usd(limits.dailyLossLimitUsd)} daily loss limit` };
  }
  if (ro) desired = reduceOnly(cur, desired);

  desired = clampAbs(desired, limits.maxPositionUsd);
  const delta = clampAbs(desired - cur, limits.maxNotionalPerTradeUsd);
  const withRo = { ...withP, reduceOnly: ro !== null };

  if (Math.abs(delta) < Math.max(limits.minTradeUsd, EPS)) {
    if (flat) return abstain(flat.code, `${cap(flat.why)}, so no position is taken.`, withRo);
    if (ro) return abstain(ro.code, `${cap(ro.why)}, so no new risk is added.`, withRo);
    return abstain(
      "hold",
      `Consensus P(${node.id}) ${pct(p)} vs baseline ${pct(q)} already matches the ${usd(cur)} ${side(cur)} position, so nothing changes.`,
      withRo,
    );
  }

  const next = cur + delta;
  const code = classify(cur, next);
  let why: string;
  if (flat) why = flat.why;
  else if (ro) why = `${ro.why}, so risk is cut toward a ${usd(desired)} target`;
  else {
    why =
      `consensus P(${node.id}) ${pct(p)} vs baseline ${pct(q)} is a ${pp(edge)} edge, ` +
      `${limits.kellyFraction}x Kelly (full ${k.toFixed(2)}${target.inst.direct ? "" : `, beta ${target.inst.beta}`}) targets ${usd(desired)} ${side(desired)} HBAR`;
    if (Math.abs(desired - cur) - Math.abs(delta) > EPS) why += `, capped at ${usd(limits.maxNotionalPerTradeUsd)} per trade`;
  }
  return trade(withRo, cur, next, limits, code, why);
}

function side(x: number): string {
  return x > 0 ? "long" : x < 0 ? "short" : "flat";
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function trade(base: TradeDecision, cur: number, next: number, limits: RiskLimits, code: DecisionCode, why: string): TradeDecision {
  const delta = clampAbs(next - cur, limits.maxNotionalPerTradeUsd);
  const action = delta > 0 ? "buy" : "sell";
  const verb = action === "buy" ? "Buy" : "Sell";
  return {
    ...base,
    action,
    code,
    targetExposureUsd: cur + delta,
    sizeUsd: Math.abs(delta),
    reason: `${verb} ${usd(delta)} of HBAR (${code}) because ${why}.`,
  };
}
