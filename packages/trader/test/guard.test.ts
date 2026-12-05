import { describe, expect, it } from "vitest";
import {
  AgentMode,
  HederaAgentAPI,
  type Context,
  type ExecuteStrategyResult,
  type TransactionStrategy,
} from "@hashgraph/hedera-agent-kit";
import { AccountId, Client, PrivateKey, ScheduleCreateTransaction, ScheduleId, Status, Transaction } from "@hiero-ledger/sdk";
import { SAUCERSWAP_TESTNET } from "../src/config.js";
import { createAgentKit } from "../src/executor.js";
import {
  checkApproval,
  checkSwap,
  DOMINO_SWAP_TOOL,
  TradeGuardPolicy,
  type GuardConfig,
  type GuardState,
  type ProposedSwap,
} from "../src/guard.js";
import { SaucerSwapSwapTool, type SwapToolParams } from "../src/plugin.js";
import { priceQuoter } from "../src/run.js";
import { limits } from "./fixtures.js";

const M = SAUCERSWAP_TESTNET;
const NOW = 1_900_000_000;
const cfg = (over: Partial<GuardConfig> = {}): GuardConfig => ({
  limits: limits(),
  allowlist: [M.whbarTokenId, M.usdcTokenId],
  routerId: M.routerId,
  usdcTokenId: M.usdcTokenId,
  usdcDecimals: 6,
  maxDeadlineSec: 900,
  ...over,
});
const state = (over: Partial<GuardState> = {}): GuardState => ({ killSwitch: false, exposureUsd: 0, dailyPnlUsd: 0, nowSec: NOW, ...over });
const swap = (over: Partial<ProposedSwap> = {}): ProposedSwap => ({
  side: "sell",
  tokenIn: M.whbarTokenId,
  tokenOut: M.usdcTokenId,
  amountIn: 1_000_000_000n,
  quotedOut: 20_000_000n,
  amountOutMin: 19_900_000n,
  notionalUsd: 20,
  scheduled: false,
  deadlineSec: NOW + 120,
  ...over,
});

describe("checkSwap (pure limit re-check)", () => {
  it("passes a small protected swap", () => {
    expect(checkSwap(swap(), cfg(), state())).toEqual([]);
  });

  it.each([
    ["kill switch", swap(), state({ killSwitch: true }), /kill switch/],
    ["non-allowlisted token", swap({ tokenOut: "0.0.1183558" }), state(), /not allowlisted/],
    ["over max notional", swap({ notionalUsd: 150, scheduled: true }), state(), /exceeds max per trade/],
    ["over max position", swap({ notionalUsd: 40 }), state({ exposureUsd: -180 }), /beyond max/],
    ["daily loss limit on an increase", swap(), state({ dailyPnlUsd: -50 }), /daily loss/],
    ["no slippage protection", swap({ amountOutMin: 0n }), state(), /unprotected/],
    ["slippage above max", swap({ amountOutMin: 19_000_000n }), state(), /slippage 500bps/],
    ["min above quote", swap({ amountOutMin: 30_000_000n }), state(), /exceeds the quote/],
    ["large trade not scheduled", swap({ notionalUsd: 60 }), state(), /co-sign threshold/],
    ["deadline in the past", swap({ deadlineSec: NOW - 1 }), state(), /past/],
    ["deadline too far", swap({ deadlineSec: NOW + 10_000 }), state(), /more than 900s/],
  ])("blocks: %s", (_name, s, st, re) => {
    const v = checkSwap(s, cfg(), st);
    expect(v.join("; ")).toMatch(re);
  });

  it("allows risk-reducing trades past the position and loss limits", () => {
    // Short $250 (beyond the $200 cap) and down $80 today: buying back $40 reduces risk.
    expect(checkSwap(swap({ side: "buy", tokenIn: M.usdcTokenId, tokenOut: M.whbarTokenId, notionalUsd: 40, scheduled: false, quotedOut: 1000n, amountOutMin: 996n }), cfg({ limits: limits({ coSignThresholdUsd: 50 }) }), state({ exposureUsd: -250, dailyPnlUsd: -80 }))).toEqual([]);
  });

  it("checks approvals: router spender only, allowlisted token, one trade's size", () => {
    expect(checkApproval({ spenderAccountId: M.routerId, tokenApprovals: [{ tokenId: M.usdcTokenId, amount: 50 }] }, cfg(), state())).toEqual([]);
    expect(checkApproval({ spenderAccountId: "0.0.666", tokenApprovals: [{ tokenId: M.usdcTokenId, amount: 50 }] }, cfg(), state()).join()).toMatch(/not the SaucerSwap router/);
    expect(checkApproval({ spenderAccountId: M.routerId, tokenApprovals: [{ tokenId: M.usdcTokenId, amount: 5000 }] }, cfg(), state()).join()).toMatch(/exceeds one trade/);
    expect(checkApproval({ spenderAccountId: M.routerId, tokenApprovals: [{ tokenId: "0.0.1183558", amount: 1 }] }, cfg(), state()).join()).toMatch(/not allowlisted/);
  });
});

const TRADER = "0.0.4242";
const VAULT = "0.0.4343";
const params = (over: Partial<SwapToolParams> = {}): SwapToolParams => ({
  side: "sell",
  amountIn: "1000000000",
  quotedAmountOut: "20000000",
  amountOutMin: "19900000",
  notionalUsd: 20,
  schedule: false,
  ...over,
});

function kit(st: Partial<GuardState> = {}, vault: string | null = VAULT) {
  return createAgentKit({
    network: "testnet",
    traderAccountId: TRADER,
    traderKey: PrivateKey.generateECDSA(),
    market: M,
    limits: limits(),
    vaultAccountId: vault ?? undefined,
    quoter: priceQuoter(() => 2, M),
    dryRun: true,
    offline: true,
    swapDeadlineSec: 120,
    scheduleExpirySec: 900,
    guardState: () => state({ nowSec: Math.floor(Date.now() / 1000), ...st }),
  });
}

describe("Agent Kit pipeline: TradeGuardPolicy hook inside the swap tool (dry run, no network)", () => {
  it("routes a small trade as an immediate ContractExecuteTransaction", async () => {
    const { api, client } = kit();
    const out = JSON.parse(await api.run(DOMINO_SWAP_TOOL, params()));
    client.close();
    expect(out.raw).toMatchObject({ status: "SUCCESS", mode: "bytes", txType: "ContractExecuteTransaction" });
    expect(out.raw.bytesHex.length).toBeGreaterThan(100);
  });

  it("routes a large trade as a ScheduleCreateTransaction from the vault", async () => {
    const { api, client } = kit();
    const out = JSON.parse(await api.run(DOMINO_SWAP_TOOL, params({ notionalUsd: 80, schedule: true })));
    client.close();
    expect(out.raw).toMatchObject({ status: "SUCCESS", mode: "bytes", txType: "ScheduleCreateTransaction" });
  });

  it("blocks a large trade that is not scheduled", async () => {
    const { api, guard, client } = kit();
    const out = JSON.parse(await api.run(DOMINO_SWAP_TOOL, params({ notionalUsd: 80 })));
    client.close();
    expect(out.raw.status).toBe("ERROR");
    expect(out.raw.error).toMatch(/blocked by policy: Domino trade guard: .*co-sign threshold/);
    expect(guard.lastViolations.length).toBeGreaterThan(0);
  });

  it.each([
    ["over max notional", params({ notionalUsd: 150, schedule: true }), {}, /exceeds max per trade/],
    ["unprotected swap", params({ amountOutMin: "0" }), {}, /unprotected/],
    ["position limit from live state", params({ notionalUsd: 40 }), { exposureUsd: -180 }, /beyond max/],
    ["kill switch flipped after the decision", params(), { killSwitch: true }, /kill switch/],
  ])("blocks: %s", async (_n, p, st, re) => {
    const { api, client } = kit(st);
    const out = JSON.parse(await api.run(DOMINO_SWAP_TOOL, p));
    client.close();
    expect(out.raw.status).toBe("ERROR");
    expect(out.raw.error).toMatch(re);
    expect(out.raw.bytesHex).toBeUndefined();
  });

  it("refuses schedule=true without a vault", async () => {
    const { api, client } = kit({}, null);
    const out = JSON.parse(await api.run(DOMINO_SWAP_TOOL, params({ notionalUsd: 80, schedule: true })));
    client.close();
    expect(out.raw.error).toMatch(/TRADER_VAULT_ID/);
  });
});

describe("Agent Kit pipeline: autonomous-style execution with a capturing strategy", () => {
  it("creates the schedule with the vault as payer and reports its schedule id", async () => {
    const captured: Transaction[] = [];
    const strategy: TransactionStrategy<ExecuteStrategyResult> = {
      async handle(tx) {
        captured.push(tx);
        return {
          raw: {
            status: Status.Success.toString(),
            accountId: null,
            tokenId: null,
            serials: [],
            transactionId: `${TRADER}@1900000000.000000001`,
            topicId: null,
            scheduleId: tx instanceof ScheduleCreateTransaction ? ScheduleId.fromString("0.0.5555") : null,
          },
          humanMessage: "ok",
        };
      },
    };
    const guard = new TradeGuardPolicy(cfg(), () => state({ nowSec: Math.floor(Date.now() / 1000) }));
    const context: Context = { accountId: TRADER, mode: AgentMode.CUSTOM_EXECUTE_TX, transactionStrategy: strategy, hooks: [guard] };
    const tool = new SaucerSwapSwapTool({ market: M, traderAccountId: TRADER, vaultAccountId: VAULT, swapDeadlineSec: 120, scheduleExpirySec: 900 });
    const client = Client.forTestnet({ scheduleNetworkUpdate: false });
    client.setOperator(AccountId.fromString(TRADER), PrivateKey.generateECDSA());
    const api = new HederaAgentAPI(client, context, [tool]);

    const big = JSON.parse(await api.run(DOMINO_SWAP_TOOL, params({ notionalUsd: 80, schedule: true })));
    expect(big.raw).toMatchObject({ status: "SUCCESS", mode: "scheduled", scheduleId: "0.0.5555" });
    const sched = captured[0] as ScheduleCreateTransaction;
    expect(sched).toBeInstanceOf(ScheduleCreateTransaction);
    expect(sched.payerAccountId?.toString()).toBe(VAULT);
    expect(sched.expirationTime).not.toBeNull();

    const small = JSON.parse(await api.run(DOMINO_SWAP_TOOL, params()));
    expect(small.raw).toMatchObject({ status: "SUCCESS", mode: "executed" });
    expect(captured[1]).not.toBeInstanceOf(ScheduleCreateTransaction);

    // A blocked call never reaches the strategy.
    const blocked = JSON.parse(await api.run(DOMINO_SWAP_TOOL, params({ notionalUsd: 80 })));
    expect(blocked.raw.status).toBe("ERROR");
    expect(captured).toHaveLength(2);
    client.close();
  });
});
