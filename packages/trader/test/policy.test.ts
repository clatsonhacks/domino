import { describe, expect, it } from "vitest";
import { parseChainSpec, type ChainSpec } from "@domino/core";
import {
  decide,
  kellyExposure,
  kellyFraction,
  liveDependencies,
  pickTarget,
  reduceOnly,
  type TradeDecision,
} from "../src/policy.js";
import { baseline, consensus, fomcSpec, H, input, limits, lowDisagreement, macroOnlySpec, T0 } from "./fixtures.js";

/** One sentence: ends with a period and has no sentence break inside. */
function oneSentence(d: TradeDecision) {
  expect(d.reason).toMatch(/\.$/);
  expect(d.reason).not.toMatch(/\.\s+[A-Z]/);
  expect(d.reason.length).toBeGreaterThan(20);
}

describe("kelly sizing", () => {
  it("backs or fades a binary event", () => {
    expect(kellyFraction(0.7, 0.5)).toBeCloseTo(0.4);
    expect(kellyFraction(0.3, 0.5)).toBeCloseTo(0.4);
    expect(kellyFraction(0.6, 0.2)).toBeCloseTo(0.5);
    expect(kellyFraction(0.5, 0.5)).toBe(0);
    expect(kellyFraction(0.7, 0)).toBe(0);
    expect(kellyFraction(0.7, 1)).toBe(0);
  });

  it("scales by the Kelly fraction and beta, signed by direction", () => {
    const L = limits();
    // HBAR-down event more likely than baseline -> short HBAR.
    expect(kellyExposure(0.7, 0.5, { direction: -1, inst: { beta: 1, direct: true } }, L)).toBeCloseTo(-100);
    // HBAR-up event more likely -> long.
    expect(kellyExposure(0.7, 0.5, { direction: 1, inst: { beta: 1, direct: true } }, L)).toBeCloseTo(100);
    // Fading an up event -> short.
    expect(kellyExposure(0.3, 0.5, { direction: 1, inst: { beta: 1, direct: true } }, L)).toBeCloseTo(-100);
    // Proxy with beta 0.5 halves the bet.
    expect(kellyExposure(0.7, 0.5, { direction: 1, inst: { beta: 0.5, direct: false } }, L)).toBeCloseTo(50);
  });

  it("caps at maxKellyBet of bankroll and at maxPositionUsd", () => {
    // full Kelly 0.8 * 0.25 = 0.2 -> capped at maxKellyBet 0.1 -> $100
    expect(kellyExposure(0.9, 0.5, { direction: 1, inst: { beta: 1, direct: true } }, limits({ maxKellyBet: 0.1 }))).toBeCloseTo(100);
    // maxPosition 30 wins
    expect(kellyExposure(0.9, 0.5, { direction: 1, inst: { beta: 1, direct: true } }, limits({ maxPositionUsd: 30, maxNotionalPerTradeUsd: 30 }))).toBeCloseTo(30);
  });

  it("reduceOnly never grows or flips a position", () => {
    expect(reduceOnly(0, 50)).toBe(0);
    expect(reduceOnly(100, 150)).toBe(100);
    expect(reduceOnly(100, 40)).toBe(40);
    expect(reduceOnly(100, -40)).toBe(0);
    expect(reduceOnly(-100, -30)).toBe(-30);
  });
});

describe("targets and dependencies", () => {
  it("prefers the direct HBAR node over the BTC proxy", () => {
    expect(pickTarget(fomcSpec(), {}, T0)!.node.id).toBe("hbar_down");
  });

  it("uses BTC as a proxy when no HBAR node exists", () => {
    const s = fomcSpec();
    const spec = parseChainSpec({ ...s, nodes: s.nodes.filter((n) => n.id !== "hbar_down") });
    const t = pickTarget(spec, {}, T0)!;
    expect(t.node.id).toBe("btc_down");
    expect(t.inst.beta).toBe(0.6);
  });

  it("returns null for informational chains and unknown target overrides", () => {
    expect(pickTarget(macroOnlySpec(), {}, T0)).toBeNull();
    expect(pickTarget(fomcSpec(), {}, T0, undefined, "dxy_up")).toBeNull();
  });

  it("live dependencies stop at the nearest resolved ancestor", () => {
    expect(liveDependencies(fomcSpec(), "hbar_down", {})).toEqual(["hbar_down", "btc_down", "dxy_up", "us2y_up"]);
    expect(liveDependencies(fomcSpec(), "hbar_down", { us2y_up: true, dxy_up: false })).toEqual(["hbar_down", "btc_down"]);
  });
});

describe("decide: abstain reasons", () => {
  it("kill switch stops everything, even exits", () => {
    const d = decide(input({ limits: limits({ killSwitch: true }), position: { exposureUsd: -80, dailyPnlUsd: 0 } }));
    expect(d).toMatchObject({ action: "abstain", code: "kill_switch", sizeUsd: 0 });
    oneSentence(d);
  });

  it("abstains on a forecast that does not match the spec", () => {
    const c = consensus();
    delete c.links.btc_down;
    const d = decide(input({ consensus: c }));
    expect(d.code).toBe("invalid_forecast");
    expect(d.reason).toContain("btc_down");
    oneSentence(d);
  });

  it("abstains when the chain has no tradable node", () => {
    const spec = macroOnlySpec();
    const d = decide(input({ spec, consensus: consensus(spec), baseline: baseline(spec), disagreement: lowDisagreement(spec) }));
    expect(d.code).toBe("no_tradable_node");
    expect(d.nodeId).toBeNull();
    oneSentence(d);
  });

  it("abstains on low edge before any upstream resolution", () => {
    const d = decide(input());
    expect(d).toMatchObject({ action: "abstain", code: "low_edge", nodeId: "hbar_down" });
    expect(d.probability).toBeCloseTo(0.5);
    expect(d.marketProbability).toBeCloseTo(0.5);
    oneSentence(d);
  });

  it("abstains on high disagreement on a live dependency", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, disagreement: { ...lowDisagreement(), btc_down: 0.3 } }));
    expect(d.code).toBe("high_disagreement");
    expect(d.reason).toContain("btc_down");
    oneSentence(d);
  });

  it("treats missing disagreement (single forecast) as too high", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, disagreement: undefined }));
    expect(d.code).toBe("high_disagreement");
    expect(d.reason).toContain("unknown");
  });

  it("ignores disagreement on nodes that already resolved", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, disagreement: { ...lowDisagreement(), us2y_up: 0.4 } }));
    expect(d.action).toBe("sell");
  });

  it("abstains when an upstream node was posted as invalid", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, unresolved: [{ nodeId: "dxy_up", reason: "end print is stale or off-window" }] }));
    expect(d.code).toBe("upstream_invalid");
    expect(d.reason).toContain("dxy_up");
    expect(d.reason).toContain("stale");
    oneSentence(d);
  });

  it("abstains when an upstream node is overdue with no resolution", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, now: new Date(T0 + 3.6 * H) }));
    expect(d.code).toBe("upstream_invalid");
    expect(d.reason).toMatch(/no resolution \d+ min after its window closed/);
  });

  it("does not add risk too close to the target window", () => {
    const now = new Date(T0 + 5 * H - 10 * 60_000);
    const d = decide(input({ outcomes: { us2y_up: true, dxy_up: true, btc_down: true }, now }));
    expect(d).toMatchObject({ action: "abstain", code: "too_close_to_window", reduceOnly: true });
    oneSentence(d);
  });

  it("holds while the target window is open", () => {
    const d = decide(input({ outcomes: { us2y_up: true, dxy_up: true, btc_down: true }, now: new Date(T0 + 6 * H), position: { exposureUsd: -70, dailyPnlUsd: 0 } }));
    expect(d).toMatchObject({ action: "abstain", code: "window_open", targetExposureUsd: -70 });
    oneSentence(d);
  });

  it("abstains once the target resolved and the book is flat", () => {
    const d = decide(input({ outcomes: { us2y_up: true, dxy_up: true, btc_down: true, hbar_down: true } }));
    expect(d.code).toBe("target_resolved");
    oneSentence(d);
  });

  it("blocks new risk after the daily loss limit", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, position: { exposureUsd: 0, dailyPnlUsd: -60 } }));
    expect(d).toMatchObject({ action: "abstain", code: "daily_loss_limit" });
    oneSentence(d);
  });

  it("holds when the position already matches the target", () => {
    const first = decide(input({ outcomes: { us2y_up: true } }));
    const d = decide(input({ outcomes: { us2y_up: true }, position: { exposureUsd: first.targetExposureUsd, dailyPnlUsd: 0 } }));
    expect(d.code).toBe("hold");
    oneSentence(d);
  });
});

describe("decide: trades", () => {
  it("sells HBAR when US2Y-up resolves and P(HBAR down) rises above baseline", () => {
    const d = decide(input({ outcomes: { us2y_up: true } }));
    expect(d.probability).toBeCloseTo(0.647, 3);
    expect(d.edge).toBeCloseTo(0.147, 3);
    expect(d.kelly).toBeCloseTo(0.294, 3);
    expect(d).toMatchObject({ action: "sell", code: "enter", nodeId: "hbar_down" });
    expect(d.sizeUsd).toBeCloseTo(73.5, 6);
    expect(d.targetExposureUsd).toBeCloseTo(-73.5, 6);
    expect(d.reason).toMatch(/^Sell \$73\.50 of HBAR \(enter\) because consensus P\(hbar_down\) 64\.7% vs baseline 50\.0%/);
    oneSentence(d);
  });

  it("buys HBAR when US2Y-up resolves no and P(HBAR down) falls", () => {
    const d = decide(input({ outcomes: { us2y_up: false } }));
    expect(d.probability).toBeCloseTo(0.353, 3);
    expect(d).toMatchObject({ action: "buy", code: "enter" });
    expect(d.targetExposureUsd).toBeCloseTo(73.5, 6);
  });

  it("re-decides after each upstream resolution: abstain -> enter short -> flip long", () => {
    const before = decide(input());
    expect(before.code).toBe("low_edge");

    const afterRoot = decide(input({ outcomes: { us2y_up: true } }));
    expect(afterRoot.action).toBe("sell");

    // DXY surprises (does not rise): P(HBAR down) collapses to 0.29 before the HBAR window.
    const afterDxy = decide(
      input({ outcomes: { us2y_up: true, dxy_up: false }, now: new Date(T0 + 3 * H + 60_000), position: { exposureUsd: afterRoot.targetExposureUsd, dailyPnlUsd: 0 } }),
    );
    expect(afterDxy.probability).toBeCloseTo(0.29, 3);
    expect(afterDxy).toMatchObject({ action: "buy", code: "flip" });
    // desired +105, from -73.5 is +178.5, capped at $100 per trade
    expect(afterDxy.sizeUsd).toBeCloseTo(100);
    expect(afterDxy.targetExposureUsd).toBeCloseTo(26.5);
    expect(afterDxy.reason).toContain("capped at $100.00 per trade");
  });

  it("exits a position when the edge disappears", () => {
    const d = decide(input({ position: { exposureUsd: -73.5, dailyPnlUsd: 0 } }));
    expect(d).toMatchObject({ action: "buy", code: "exit", targetExposureUsd: 0 });
    expect(d.sizeUsd).toBeCloseTo(73.5);
    expect(d.reason).toContain("within 5.0pp");
    oneSentence(d);
  });

  it("exits when disagreement rises on a held position", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, disagreement: { ...lowDisagreement(), hbar_down: 0.2 }, position: { exposureUsd: -60, dailyPnlUsd: 0 } }));
    expect(d).toMatchObject({ action: "buy", code: "exit" });
  });

  it("exits when an upstream node turns invalid", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, unresolved: [{ nodeId: "dxy_up", reason: "needs review" }], position: { exposureUsd: -60, dailyPnlUsd: 0 } }));
    expect(d).toMatchObject({ action: "buy", code: "exit", sizeUsd: 60 });
  });

  it("exits after the target resolves", () => {
    const d = decide(input({ outcomes: { us2y_up: true, dxy_up: true, btc_down: true, hbar_down: false }, position: { exposureUsd: -73.5, dailyPnlUsd: 0 } }));
    expect(d).toMatchObject({ action: "buy", code: "exit", targetExposureUsd: 0 });
    expect(d.reason).toContain("resolved no");
  });

  it("allows only reductions inside the no-new-risk buffer", () => {
    const now = new Date(T0 + 5 * H - 10 * 60_000);
    const outcomes = { us2y_up: true, dxy_up: true, btc_down: true };
    // Long while the chain now says HBAR likely falls: close, but do not flip short.
    const d = decide(input({ outcomes, now, position: { exposureUsd: 50, dailyPnlUsd: 0 } }));
    expect(d).toMatchObject({ action: "sell", code: "exit", reduceOnly: true, targetExposureUsd: 0 });
    expect(d.reason).toContain("no-new-risk buffer");
  });

  it("cuts toward target but never adds after the daily loss limit", () => {
    const d = decide(input({ outcomes: { us2y_up: true }, position: { exposureUsd: -100, dailyPnlUsd: -60 } }));
    expect(d).toMatchObject({ action: "buy", code: "reduce", reduceOnly: true });
    expect(d.targetExposureUsd).toBeCloseTo(-73.5);
  });

  it("caps the trade at maxNotionalPerTradeUsd and the position at maxPositionUsd", () => {
    const a = decide(input({ outcomes: { us2y_up: true }, limits: limits({ maxNotionalPerTradeUsd: 20, coSignThresholdUsd: 10 }) }));
    expect(a.sizeUsd).toBe(20);
    expect(a.reason).toContain("capped at $20.00 per trade");
    const b = decide(input({ outcomes: { us2y_up: true }, limits: limits({ maxPositionUsd: 40, maxNotionalPerTradeUsd: 40 }) }));
    expect(b.targetExposureUsd).toBeCloseTo(-40);
    // Already beyond the cap (price moved): trade back inside it.
    const c = decide(input({ outcomes: { us2y_up: true }, limits: limits({ maxPositionUsd: 40, maxNotionalPerTradeUsd: 40 }), position: { exposureUsd: -55, dailyPnlUsd: 0 } }));
    expect(c).toMatchObject({ action: "buy", code: "reduce" });
    expect(c.targetExposureUsd).toBeCloseTo(-40);
  });

  it("sizes BTC-proxy trades with beta", () => {
    const s = fomcSpec();
    const spec: ChainSpec = parseChainSpec({ ...s, nodes: s.nodes.filter((n) => n.id !== "hbar_down") });
    const d = decide(input({ spec, consensus: consensus(spec), baseline: baseline(spec), disagreement: lowDisagreement(spec), outcomes: { us2y_up: true } }));
    // P(btc_down) 0.71 vs 0.5: kelly 0.42, x0.25 x beta 0.6 = 0.063 -> $63 short
    expect(d).toMatchObject({ action: "sell", nodeId: "btc_down" });
    expect(d.sizeUsd).toBeCloseTo(63);
    expect(d.reason).toContain("beta 0.6");
  });

  it("is deterministic", () => {
    const i = input({ outcomes: { us2y_up: true } });
    expect(decide(i)).toEqual(decide(i));
  });
});
