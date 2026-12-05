import { describe, expect, it } from "vitest";
import { decodeMessage, encodeMessage } from "@domino/hedera";
import { SAUCERSWAP_TESTNET } from "../src/config.js";
import { Executor, type ToolRunner } from "../src/executor.js";
import { APPROVE_TOKEN_ALLOWANCE_TOOL, DOMINO_SWAP_TOOL } from "../src/guard.js";
import { buildTradeMessage, type TraderTradeMessage } from "../src/messages.js";
import { decide, type TradeDecision } from "../src/policy.js";
import { priceQuoter } from "../src/run.js";
import { input, limits } from "./fixtures.js";

const M = SAUCERSWAP_TESTNET;
const PRICE = 2; // testnet pool price, USDC per HBAR

function fakeApi(reply: (method: string, args: Record<string, unknown>) => unknown) {
  const calls: { method: string; args: Record<string, unknown> }[] = [];
  const api: ToolRunner = {
    async run(method, args) {
      calls.push({ method, args: args as Record<string, unknown> });
      return JSON.stringify(reply(method, args as Record<string, unknown>));
    },
  };
  return { api, calls };
}

const ok = (raw: Record<string, unknown>) => ({ raw: { status: "SUCCESS", ...raw }, humanMessage: "ok" });

function sink() {
  const posted: TraderTradeMessage[] = [];
  return { posted, sink: { post: async (m: TraderTradeMessage) => (posted.push(m), { sequenceNumber: posted.length }) } };
}

function executor(api: ToolRunner, over: Partial<ConstructorParameters<typeof Executor>[0]> = {}) {
  const s = sink();
  const e = new Executor({
    market: M,
    limits: limits(),
    dryRun: false,
    traderAccountId: "0.0.4242",
    vaultAccountId: "0.0.4343",
    api,
    quoter: priceQuoter(() => PRICE, M),
    sink: s.sink,
    ...over,
  });
  return { e, posted: s.posted };
}

const sellDecision = (size: number): TradeDecision => ({ ...decide(input({ outcomes: { us2y_up: true } })), sizeUsd: size });

describe("Executor", () => {
  it("posts abstentions without touching the chain", async () => {
    const { api, calls } = fakeApi(() => ok({}));
    const { e, posted } = executor(api);
    const r = await e.execute(decide(input()), { hbarUsd: PRICE });
    expect(r.status).toBe("abstained");
    expect(calls).toHaveLength(0);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: "trade", action: "abstain", code: "low_edge", nodeId: "hbar_down", status: "abstained" });
    expect(posted[0]!.amountIn).toBeUndefined();
  });

  it("routes a small sell immediately with amountOutMin from a fresh quote", async () => {
    const { api, calls } = fakeApi(() => ok({ mode: "executed", transactionId: "0.0.4242@1.2" }));
    const { e, posted } = executor(api);
    const d = sellDecision(20);
    const r = await e.execute(d, { hbarUsd: PRICE });
    expect(r).toMatchObject({ status: "executed", route: "immediate", txId: "0.0.4242@1.2" });
    // $20 at $2/HBAR = 10 HBAR = 1e9 tinybar; quote less 0.3% fee; min = quote less 50bps
    expect(r.amountIn).toBe(1_000_000_000n);
    expect(r.quotedOut).toBe(19_940_000n);
    expect(r.amountOutMin).toBe((19_940_000n * 9950n) / 10_000n);
    expect(calls).toEqual([
      {
        method: DOMINO_SWAP_TOOL,
        args: expect.objectContaining({ side: "sell", amountIn: "1000000000", amountOutMin: r.amountOutMin!.toString(), schedule: false, notionalUsd: 20 }),
      },
    ]);
    expect(posted[0]).toMatchObject({ action: "sell", status: "executed", txId: "0.0.4242@1.2", tokenIn: M.whbarTokenId, tokenOut: M.usdcTokenId, amountIn: "1000000000", route: "immediate" });
  });

  it("routes trades above the co-sign threshold to a schedule", async () => {
    const { api, calls } = fakeApi(() => ok({ mode: "scheduled", transactionId: "0.0.4242@1.3", scheduleId: "0.0.777" }));
    const { e, posted } = executor(api);
    const r = await e.execute(sellDecision(73.5), { hbarUsd: PRICE });
    expect(r).toMatchObject({ status: "scheduled", route: "scheduled", scheduleId: "0.0.777" });
    expect(calls[0]!.args.schedule).toBe(true);
    expect(posted[0]!.reason).toContain("co-signer");
    expect(posted[0]!.scheduleId).toBe("0.0.777");
  });

  it("blocks scheduled trades when no vault is configured", async () => {
    const { api, calls } = fakeApi(() => ok({}));
    const { e, posted } = executor(api, { vaultAccountId: undefined });
    const r = await e.execute(sellDecision(73.5), { hbarUsd: PRICE });
    expect(r.status).toBe("blocked");
    expect(calls).toHaveLength(0);
    expect(posted[0]!.status).toBe("blocked");
  });

  it("reports guard blocks with the violated limits", async () => {
    const { api } = fakeApi(() => ({
      raw: { status: "ERROR", error: "Failed to execute Domino SaucerSwap swap: Action domino_saucerswap_swap_tool blocked by policy: Domino trade guard: kill switch is on; deadline is in the past" },
      humanMessage: "x",
    }));
    const { e, posted } = executor(api);
    const r = await e.execute(sellDecision(20), { hbarUsd: PRICE });
    expect(r.status).toBe("blocked");
    expect(r.violations).toEqual(["kill switch is on", "deadline is in the past"]);
    expect(posted[0]!.reason).toContain("Blocked by trade guard: kill switch is on");
  });

  it("reports network failures as failed, with the SDK error code", async () => {
    const { api } = fakeApi(() => ({ raw: { status: "ERROR", errorCode: "CONTRACT_REVERT_EXECUTED", error: "receipt", transactionId: "0.0.4242@9.9" }, humanMessage: "x" }));
    const { e } = executor(api);
    const r = await e.execute(sellDecision(20), { hbarUsd: PRICE });
    expect(r).toMatchObject({ status: "failed", txId: "0.0.4242@9.9" });
    expect(r.message.reason).toContain("CONTRACT_REVERT_EXECUTED");
  });

  it("approves the router for exactly the USDC input before a buy when the allowance is short", async () => {
    const { api, calls } = fakeApi((m) => (m === APPROVE_TOKEN_ALLOWANCE_TOOL ? ok({ transactionId: "a" }) : ok({ mode: "executed", transactionId: "b" })));
    const { e } = executor(api, { allowance: async () => 0n });
    const d: TradeDecision = { ...decide(input({ outcomes: { us2y_up: false } })), sizeUsd: 25 };
    const r = await e.execute(d, { hbarUsd: PRICE });
    expect(r.status).toBe("executed");
    expect(calls.map((c) => c.method)).toEqual([APPROVE_TOKEN_ALLOWANCE_TOOL, DOMINO_SWAP_TOOL]);
    expect(calls[0]!.args).toMatchObject({ spenderAccountId: M.routerId, tokenApprovals: [{ tokenId: M.usdcTokenId, amount: 25 }] });
    expect(calls[1]!.args).toMatchObject({ side: "buy", amountIn: "25000000" });
  });

  it("skips the approval when the allowance already covers the trade, and blocks a short vault allowance", async () => {
    const { api, calls } = fakeApi(() => ok({ mode: "executed", transactionId: "b" }));
    const buy: TradeDecision = { ...decide(input({ outcomes: { us2y_up: false } })), sizeUsd: 25 };
    await executor(api, { allowance: async () => 10n ** 12n }).e.execute(buy, { hbarUsd: PRICE });
    expect(calls.map((c) => c.method)).toEqual([DOMINO_SWAP_TOOL]);
    const big: TradeDecision = { ...buy, sizeUsd: 80 };
    const r = await executor(api, { allowance: async () => 0n }).e.execute(big, { hbarUsd: PRICE });
    expect(r.status).toBe("blocked");
    expect(r.violations![0]).toContain("vault 0.0.4343 router allowance");
  });

  it("dry run quotes and builds but posts nothing unless asked", async () => {
    const { api } = fakeApi(() => ok({ mode: "bytes", transactionId: "x", bytesHex: "0a0b" }));
    const quiet = executor(api, { dryRun: true });
    const r = await quiet.e.execute(sellDecision(20), { hbarUsd: PRICE });
    expect(r).toMatchObject({ status: "dry_run", bytesHex: "0a0b" });
    expect(r.message.dryRun).toBe(true);
    expect(quiet.posted).toHaveLength(0);
    const loud = executor(api, { dryRun: true, postInDryRun: true });
    await loud.e.execute(sellDecision(20), { hbarUsd: PRICE });
    expect(loud.posted).toHaveLength(1);
  });

  it("fails closed when the quote fails or there is no price", async () => {
    const { api, calls } = fakeApi(() => ok({}));
    const bad = executor(api, { quoter: { quote: async () => { throw new Error("mirror down"); } } });
    expect((await bad.e.execute(sellDecision(20), { hbarUsd: PRICE })).status).toBe("failed");
    expect((await executor(api).e.execute(sellDecision(20), { hbarUsd: 0 })).status).toBe("blocked");
    expect(calls).toHaveLength(0);
  });

  it("keeps working when posting to HCS fails", async () => {
    const { api } = fakeApi(() => ok({ mode: "executed", transactionId: "t" }));
    const e = new Executor({
      market: M,
      limits: limits(),
      dryRun: false,
      traderAccountId: "0.0.4242",
      api,
      quoter: priceQuoter(() => PRICE, M),
      sink: { post: async () => { throw new Error("BUSY"); } },
    });
    const r = await e.execute(sellDecision(20), { hbarUsd: PRICE });
    expect(r).toMatchObject({ status: "executed", postError: "BUSY" });
  });
});

describe("TradeMessage building", () => {
  it("round-trips through the shared HCS codec and stays small", () => {
    const d = decide(input({ outcomes: { us2y_up: true } }));
    const m = buildTradeMessage(d, { status: "scheduled", tokenIn: M.whbarTokenId, tokenOut: M.usdcTokenId, amountIn: 3_675_000_000n, quotedOut: 73_279_500n, amountOutMin: 72_913_102n, route: "scheduled", scheduleId: "0.0.9" });
    const back = decodeMessage(encodeMessage(m));
    expect(back).toEqual(JSON.parse(JSON.stringify(m)));
    expect(m).toMatchObject({ type: "trade", chainId: "fomc-test", nodeId: "hbar_down", action: "sell", amountIn: "3675000000", code: "enter" });
    expect(m.probability).toBeCloseTo(0.647, 3);
    expect(encodeMessage(m).length).toBeLessThan(1024 * 2);
  });

  it("uses the fallback node id and drops trade fields for abstentions", () => {
    const d: TradeDecision = { ...decide(input()), nodeId: null };
    const m = buildTradeMessage(d, { status: "abstained", tokenIn: "x", amountIn: 5n }, "us2y_up");
    expect(m.nodeId).toBe("us2y_up");
    expect(m.tokenIn).toBeUndefined();
    expect(m.amountIn).toBeUndefined();
  });

  it("truncates very long reasons", () => {
    const d: TradeDecision = { ...decide(input()), reason: "x".repeat(2000) };
    expect(buildTradeMessage(d, { status: "abstained" }).reason.length).toBeLessThanOrEqual(480);
  });
});
