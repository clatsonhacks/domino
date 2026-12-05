import { describe, expect, it } from "vitest";
import { hashscanUrl, killSwitchOn, limitsFromEnv, marketFromEnv, mirrorUrl, RiskLimits, SAUCERSWAP_TESTNET, TraderEnv } from "../src/config.js";

const ENV = { TRADER_ACCOUNT_ID: "0.0.4242", TRADER_KEY: "302e0201" };

describe("config", () => {
  it("parses env with safe defaults: testnet, dry run, kill switch off", () => {
    const env = TraderEnv.parse(ENV);
    expect(env.TRADER_DRY_RUN).toBe(true);
    expect(env.TRADER_KILL_SWITCH).toBe(false);
    expect(marketFromEnv(env)).toEqual(SAUCERSWAP_TESTNET);
    expect(mirrorUrl(env)).toBe("https://testnet.mirrornode.hedera.com");
    const L = limitsFromEnv(env);
    expect(L).toMatchObject({ maxNotionalPerTradeUsd: 100, coSignThresholdUsd: 50, kellyFraction: 0.25 });
  });

  it("honours overrides and the live kill switch", () => {
    const env = TraderEnv.parse({ ...ENV, TRADER_DRY_RUN: "0", TRADER_KILL_SWITCH: "1", USDC_TOKEN_ID: "0.0.429274", SAUCERSWAP_POOL_FEE: "1500" });
    expect(env.TRADER_DRY_RUN).toBe(false);
    expect(marketFromEnv(env)).toMatchObject({ usdcTokenId: "0.0.429274", poolFee: 1500 });
    expect(killSwitchOn(env)).toBe(true);
    const off = TraderEnv.parse(ENV);
    expect(killSwitchOn(off, () => false)).toBe(false);
    expect(killSwitchOn(off, () => true)).toBe(true);
  });

  it("rejects inconsistent limits", () => {
    const base = { bankrollUsd: 100, maxNotionalPerTradeUsd: 10, maxPositionUsd: 20, dailyLossLimitUsd: 5, coSignThresholdUsd: 5 };
    expect(() => RiskLimits.parse({ ...base, slippageBps: 200, maxSlippageBps: 100 })).toThrow();
    expect(() => RiskLimits.parse({ ...base, maxNotionalPerTradeUsd: 50 })).toThrow();
    expect(() => TraderEnv.parse({ ...ENV, TRADER_ACCOUNT_ID: "alice" })).toThrow();
  });

  it("formats HashScan links", () => {
    expect(hashscanUrl("testnet", "transaction", "0.0.4242@1700000000.000000001")).toBe("https://hashscan.io/testnet/transaction/0.0.4242@1700000000.000000001");
    expect(hashscanUrl("testnet", "schedule", "0.0.5")).toBe("https://hashscan.io/testnet/schedule/0.0.5");
  });
});
