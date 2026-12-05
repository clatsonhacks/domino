import { describe, expect, it } from "vitest";
import { FIXTURE_CHAIN } from "@/fixtures/chain";
import { depths, frameAt, frameDelta, hopsFrom, lerpProbabilities, nodeState, replayAt } from "../derive";
import type { ProbabilityFrame } from "../types";

const frames: ProbabilityFrame[] = [
  { afterSeq: null, outcomes: {}, probabilities: { a: 0.4, b: 0.4 } },
  { afterSeq: 10, outcomes: { a: true }, probabilities: { a: 1, b: 0.8 } },
  { afterSeq: 20, outcomes: { a: true, b: false }, probabilities: { a: 1, b: 0 } },
];

describe("frameAt", () => {
  it("returns the last frame at or before seq", () => {
    expect(frameAt(frames, 1)?.afterSeq).toBeNull();
    expect(frameAt(frames, 9)?.afterSeq).toBeNull();
    expect(frameAt(frames, 10)?.afterSeq).toBe(10);
    expect(frameAt(frames, 19)?.afterSeq).toBe(10);
    expect(frameAt(frames, 999)?.afterSeq).toBe(20);
  });
  it("handles empty input", () => {
    expect(frameAt(undefined, 5)).toBeUndefined();
    expect(frameAt([], 5)).toBeUndefined();
  });
});

describe("lerpProbabilities / frameDelta", () => {
  it("interpolates and clamps t", () => {
    const a = { x: 0.2, y: 0.8 };
    const b = { x: 0.6, y: 0.4 };
    expect(lerpProbabilities(a, b, 0)).toEqual(a);
    expect(lerpProbabilities(a, b, 1)).toEqual(b);
    const mid = lerpProbabilities(a, b, 0.5);
    expect(mid.x).toBeCloseTo(0.4);
    expect(mid.y).toBeCloseTo(0.6);
    expect(lerpProbabilities(a, b, 2)).toEqual(b);
    expect(lerpProbabilities(a, b, -1)).toEqual(a);
  });
  it("uses the target when the source has no value", () => {
    expect(lerpProbabilities(undefined, { x: 0.3 }, 0.5)).toEqual({ x: 0.3 });
  });
  it("computes per-node deltas", () => {
    const d = frameDelta(frames[0]!.probabilities, frames[1]!.probabilities);
    expect(d.a).toBeCloseTo(0.6);
    expect(d.b).toBeCloseTo(0.4);
  });
});

describe("topology", () => {
  const nodes = [
    { id: "r", parent: null },
    { id: "a", parent: "r" },
    { id: "b", parent: "a" },
    { id: "c", parent: "b" },
  ];
  it("hopsFrom counts descendants only", () => {
    expect(hopsFrom(nodes, "a")).toEqual({ a: 0, b: 1, c: 2 });
    expect(hopsFrom(nodes, "c")).toEqual({ c: 0 });
  });
  it("depths are root-first", () => {
    expect(depths(nodes)).toEqual({ r: 0, a: 1, b: 2, c: 3 });
  });
});

describe("nodeState", () => {
  const w = { start: "2026-12-05T08:00:00Z", end: "2026-12-05T08:02:00Z" };
  it("derives time-based states from the window", () => {
    expect(nodeState({ status: "pending", window: w }, Date.parse("2026-12-05T07:59:00Z"))).toBe("scheduled");
    expect(nodeState({ status: "pending", window: w }, Date.parse("2026-12-05T08:01:00Z"))).toBe("open");
    expect(nodeState({ status: "open", window: w }, Date.parse("2026-12-05T08:03:00Z"))).toBe("awaiting");
  });
  it("keeps terminal statuses", () => {
    expect(nodeState({ status: "resolved", outcome: true, window: w }, 0)).toBe("resolved_yes");
    expect(nodeState({ status: "resolved", outcome: false, window: w }, 0)).toBe("resolved_no");
    expect(nodeState({ status: "needs_review", window: w }, 0)).toBe("needs_review");
  });
});

describe("replayAt (fixture)", () => {
  const v = FIXTURE_CHAIN;
  const end = Date.parse(v.nodes[v.nodes.length - 1]!.window.end) + 60_000;
  it("shows nothing resolved at the register message", () => {
    const r = replayAt(v, 0, end);
    expect(r.atSeq).toBe(v.timeline[0]!.seq);
    expect(r.nodes.every((n) => n.state !== "resolved_yes" && n.state !== "resolved_no")).toBe(true);
    expect(r.revealed).toBe(0);
  });
  it("matches the chain's final node states at the head", () => {
    const r = replayAt(v, v.timeline.length - 1, end);
    expect(r.isHead).toBe(true);
    for (const n of v.nodes) {
      const rn = r.nodes.find((x) => x.id === n.id)!;
      expect(rn.state).toBe(nodeState(n, end));
    }
  });
  it("resolves exactly the nodes whose resolution seq has passed", () => {
    for (let i = 0; i < v.timeline.length; i++) {
      const r = replayAt(v, i, end);
      for (const n of v.nodes) {
        const resolved = n.resolutionSeq !== undefined && n.resolutionSeq <= r.atSeq;
        expect(r.nodes.find((x) => x.id === n.id)!.resolutionSeq !== undefined).toBe(resolved);
      }
    }
  });
  it("clamps out-of-range indices", () => {
    expect(replayAt(v, -5, end).index).toBe(0);
    expect(replayAt(v, 999, end).index).toBe(v.timeline.length - 1);
  });
});
