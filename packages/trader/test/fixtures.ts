import { parseChainSpec, PYTH_FEEDS, type ChainForecast, type ChainSpec, type Outcomes } from "@domino/core";
import { makeRegister, type DominoMessage, type TopicRecord } from "@domino/hedera";
import { RiskLimits, type RiskLimitsInput } from "../src/config.js";
import type { PolicyInput } from "../src/policy.js";

export const H = 3_600_000;
/** Decision time. Root window opens one hour later. */
export const T0 = Date.parse("2026-12-09T18:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

const move = (symbol: keyof typeof PYTH_FEEDS, direction: "up" | "down", unit: "pct" | "abs", value: number) => ({
  kind: "pyth_move" as const,
  feedId: PYTH_FEEDS[symbol],
  symbol,
  direction,
  threshold: { unit, value },
});

/** FOMC-style chain: US2Y up -> DXY up -> BTC down -> HBAR down. */
export function fomcSpec(): ChainSpec {
  return parseChainSpec({
    id: "fomc-test",
    title: "test chain",
    commitDeadline: iso(T0 + 0.5 * H),
    nodes: [
      { id: "us2y_up", label: "US2Y up", parent: null, linkType: "root:fomc->us2y", source: move("InterestRate.US2Y", "up", "abs", 0.05), window: { start: iso(T0 + H), end: iso(T0 + 2 * H) } },
      { id: "dxy_up", label: "DXY up", parent: "us2y_up", linkType: "us2y->dxy", source: move("FX.USDXY", "up", "pct", 0.15), window: { start: iso(T0 + 2 * H), end: iso(T0 + 3 * H) } },
      { id: "btc_down", label: "BTC down", parent: "dxy_up", linkType: "dxy->btc", source: move("Crypto.BTC/USD", "down", "pct", 0.75), window: { start: iso(T0 + 3 * H), end: iso(T0 + 5 * H) } },
      { id: "hbar_down", label: "HBAR down", parent: "btc_down", linkType: "btc->hbar", source: move("Crypto.HBAR/USD", "down", "pct", 1.5), window: { start: iso(T0 + 5 * H), end: iso(T0 + 9 * H) } },
    ],
  });
}

/** Chain with no tradable node (macro only). */
export function macroOnlySpec(): ChainSpec {
  return parseChainSpec({
    id: "macro-only",
    title: "macro only",
    commitDeadline: iso(T0 + 0.5 * H),
    nodes: [
      { id: "us2y_up", label: "US2Y up", parent: null, linkType: "root", source: move("InterestRate.US2Y", "up", "abs", 0.05), window: { start: iso(T0 + H), end: iso(T0 + 2 * H) } },
      { id: "dxy_up", label: "DXY up", parent: "us2y_up", linkType: "us2y->dxy", source: move("FX.USDXY", "up", "pct", 0.15), window: { start: iso(T0 + 2 * H), end: iso(T0 + 3 * H) } },
    ],
  });
}

/** Strong-transmission consensus: every link moves its child a lot. Unconditional P is 0.5 everywhere. */
export function consensus(spec = fomcSpec(), over: Partial<Record<string, [number, number]>> = {}, root = 0.5): ChainForecast {
  const links: ChainForecast["links"] = {};
  const def: Record<string, [number, number]> = { dxy_up: [0.85, 0.15], btc_down: [0.8, 0.2], hbar_down: [0.85, 0.15] };
  for (const n of spec.nodes) {
    if (n.parent === null) continue;
    const [a, b] = over[n.id] ?? def[n.id] ?? [0.5, 0.5];
    links[n.id] = { pGivenParent: a, pGivenNotParent: b };
  }
  return { chainId: spec.id, agentId: "consensus", root: { p: root }, links };
}

/** Baseline: base rate 0.5 with no transmission (the parent tells you nothing). */
export function baseline(spec = fomcSpec(), rate = 0.5): ChainForecast {
  const links: ChainForecast["links"] = {};
  for (const n of spec.nodes) if (n.parent !== null) links[n.id] = { pGivenParent: rate, pGivenNotParent: rate };
  return { chainId: spec.id, agentId: "baseline", root: { p: rate }, links };
}

export function lowDisagreement(spec = fomcSpec(), d = 0.05): Record<string, number> {
  return Object.fromEntries(spec.nodes.map((n) => [n.id, d]));
}

export const LIMITS_INPUT: RiskLimitsInput = {
  bankrollUsd: 1000,
  maxNotionalPerTradeUsd: 100,
  maxPositionUsd: 200,
  minEdge: 0.05,
  maxDisagreement: 0.15,
  minTimeBeforeWindowSec: 900,
  unresolvedGraceSec: 1800,
  dailyLossLimitUsd: 50,
  kellyFraction: 0.25,
  maxKellyBet: 0.2,
  minTradeUsd: 1,
  coSignThresholdUsd: 50,
  slippageBps: 50,
  maxSlippageBps: 100,
};
export const limits = (over: Partial<RiskLimitsInput> = {}) => RiskLimits.parse({ ...LIMITS_INPUT, ...over });

export function input(over: Partial<PolicyInput> = {}): PolicyInput {
  const spec = over.spec ?? fomcSpec();
  return {
    spec,
    consensus: consensus(spec),
    baseline: baseline(spec),
    disagreement: lowDisagreement(spec),
    outcomes: {},
    unresolved: [],
    now: new Date(T0),
    position: { exposureUsd: 0, dailyPnlUsd: 0 },
    limits: limits(),
    ...over,
  };
}

export const RESOLVER = "0.0.7002";
export const OPERATOR = "0.0.7001";

/** Topic records: register, then a resolution per outcome, from the resolver. */
export function records(spec: ChainSpec, outcomes: Outcomes = {}, extra: { payer: string; message: DominoMessage }[] = []): TopicRecord[] {
  const out: TopicRecord[] = [];
  let seq = 0;
  const push = (payer: string, message: DominoMessage) => {
    seq += 1;
    out.push({ sequenceNumber: seq, consensusTimestamp: `${1_800_000_000 + seq}.000000000`, payerAccountId: payer, message });
  };
  push(OPERATOR, makeRegister(spec));
  for (const [nodeId, happened] of Object.entries(outcomes)) {
    push(RESOLVER, { type: "resolution", chainId: spec.id, nodeId, resolution: { status: "resolved", happened, detail: "test" }, evidence: [] });
  }
  for (const e of extra) push(e.payer, e.message);
  return out;
}
