import { describe, expect, it } from "vitest";
import { fmtCountdown, fmtHash, fmtPct, fmtPp, fmtSkill, fmtTime, fmtUnits, MINUS, shortSymbol } from "../format";

describe("fmtPct", () => {
  it("rounds to whole percent", () => {
    expect(fmtPct(0.634)).toBe("63%");
    expect(fmtPct(0.5)).toBe("50%");
  });
  it("never shows 0% or 100% for unresolved forecasts", () => {
    expect(fmtPct(0.001)).toBe("<1%");
    expect(fmtPct(0.999)).toBe(">99%");
    expect(fmtPct(0)).toBe("<1%");
  });
  it("shows the extremes once resolved", () => {
    expect(fmtPct(1, { resolved: true })).toBe("100%");
    expect(fmtPct(0, { resolved: true })).toBe("0%");
  });
  it("handles missing values", () => {
    expect(fmtPct(undefined)).toBe("—");
    expect(fmtPct(Number.NaN)).toBe("—");
  });
});

describe("fmtPp / fmtSkill", () => {
  it("uses U+2212 for negatives", () => {
    expect(fmtPp(0.22)).toBe("+22pp");
    expect(fmtPp(-0.04)).toBe(`${MINUS}4pp`);
    expect(fmtPp(0.001)).toBe("0pp");
    expect(fmtSkill(-0.1234)).toBe(`${MINUS}0.123`);
    expect(fmtSkill(0.05)).toBe("+0.050");
    expect(fmtSkill(0)).toBe("0.000");
  });
});

describe("fmtUnits", () => {
  it("formats 6-decimal base units with separators", () => {
    expect(fmtUnits("1234567890")).toBe("1,234.57");
    expect(fmtUnits("5000000")).toBe("5.00");
    expect(fmtUnits("0")).toBe("0.00");
  });
  it("is bigint-safe beyond 2^53", () => {
    expect(fmtUnits(123456789012345678901234n, 6)).toBe("123,456,789,012,345,678.90");
  });
  it("rounds half up and carries into the whole part", () => {
    expect(fmtUnits("1995000")).toBe("2.00");
    expect(fmtUnits("1994999")).toBe("1.99");
  });
  it("handles negatives and garbage", () => {
    expect(fmtUnits("-2500000")).toBe(`${MINUS}2.50`);
    expect(fmtUnits("abc")).toBe("—");
    expect(fmtUnits(undefined)).toBe("—");
  });
});

describe("fmtHash", () => {
  it("abbreviates hex hashes and keeps 0x", () => {
    expect(fmtHash("9f3a00000000c21e")).toBe("9f3a…c21e");
    expect(fmtHash("0xabcdef0123456789")).toBe("0xabcd…6789");
    expect(fmtHash("short")).toBe("short");
    expect(fmtHash(undefined)).toBe("—");
  });
});

describe("time", () => {
  it("formats UTC times and countdowns", () => {
    expect(fmtTime(Date.UTC(2026, 11, 5, 19, 42, 7))).toBe("19:42Z");
    expect(fmtTime(Date.UTC(2026, 11, 5, 19, 42, 7), true)).toBe("19:42:07Z");
    expect(fmtCountdown(65_000)).toBe("01:05");
    expect(fmtCountdown(3_725_000)).toBe("01:02:05");
    expect(fmtCountdown(-5)).toBe("00:00");
  });
});

describe("shortSymbol", () => {
  it("shortens Pyth symbols", () => {
    expect(shortSymbol("Crypto.BTC/USD")).toBe("BTC");
    expect(shortSymbol("InterestRate.US2Y")).toBe("US2Y");
    expect(shortSymbol("FX.USDXY")).toBe("DXY");
  });
});
