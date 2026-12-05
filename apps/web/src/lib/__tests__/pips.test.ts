import { describe, expect, it } from "vitest";
import { PIP_LAYOUTS, pipsFor, type PipCount } from "../derive";

describe("pipsFor", () => {
  it("maps probability to round(p*6)", () => {
    expect(pipsFor(0)).toBe(0);
    expect(pipsFor(0.08)).toBe(0);
    expect(pipsFor(0.09)).toBe(1);
    expect(pipsFor(0.5)).toBe(3);
    expect(pipsFor(0.63)).toBe(4);
    expect(pipsFor(0.92)).toBe(6);
    expect(pipsFor(1)).toBe(6);
  });
  it("clamps and tolerates bad input", () => {
    expect(pipsFor(-0.2)).toBe(0);
    expect(pipsFor(1.4)).toBe(6);
    expect(pipsFor(undefined)).toBe(0);
    expect(pipsFor(Number.NaN)).toBe(0);
  });
});

describe("PIP_LAYOUTS", () => {
  it("has n pips for face n, all on the 3x3 grid and unique", () => {
    for (const n of [0, 1, 2, 3, 4, 5, 6] as PipCount[]) {
      const l = PIP_LAYOUTS[n];
      expect(l).toHaveLength(n);
      expect(new Set(l.map(([c, r]) => `${c},${r}`)).size).toBe(n);
      for (const [c, r] of l) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(2);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(2);
      }
    }
  });
  it("is point-symmetric like a real domino face", () => {
    for (const n of [1, 2, 3, 4, 5, 6] as PipCount[]) {
      const set = new Set(PIP_LAYOUTS[n].map(([c, r]) => `${c},${r}`));
      for (const [c, r] of PIP_LAYOUTS[n]) expect(set.has(`${2 - c},${2 - r}`)).toBe(true);
    }
  });
});
