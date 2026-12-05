import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DominoMessage, TopicRecord } from "@domino/hedera";
import { Book } from "../src/book.js";
import { SAUCERSWAP_TESTNET } from "../src/config.js";
import { Executor, type ToolRunner } from "../src/executor.js";
import type { TraderTradeMessage } from "../src/messages.js";
import { createSimTrader, priceQuoter, Runner, type RoundInput } from "../src/run.js";
import { baseline, consensus, fomcSpec, H, limits, lowDisagreement, records, RESOLVER, T0 } from "./fixtures.js";

const M = SAUCERSWAP_TESTNET;
const spec = fomcSpec();
const round: RoundInput = { chainId: spec.id, consensus: consensus(spec), baseline: baseline(spec), disagreement: lowDisagreement(spec) };

describe("Book", () => {
  it("tracks exposure, average cost and realised P&L", () => {
    const b = new Book();
    const now = new Date(T0);
    b.apply("buy", 100, 2, now); // +50 HBAR @ 2
    expect(b.position(now, 2)).toEqual({ exposureUsd: 100, dailyPnlUsd: 0 });
    expect(b.position(now, 2.2).dailyPnlUsd).toBeCloseTo(10);
    b.apply("sell", 55, 2.2, now); // close 25 HBAR at +0.2
    expect(b.state.realisedTodayUsd).toBeCloseTo(5);
    expect(b.state.hbar).toBeCloseTo(25);
    b.apply("sell", 110, 2.2, now); // close 25 (+5), open short 25 @ 2.2
    expect(b.state.realisedTodayUsd).toBeCloseTo(10);
    expect(b.state.hbar).toBeCloseTo(-25);
    expect(b.state.avgPrice).toBeCloseTo(2.2);
    expect(b.position(now, 2.0).dailyPnlUsd).toBeCloseTo(15);
  });

  it("resets daily P&L at the UTC day boundary and persists", async () => {
    const b = new Book();
    b.apply("buy", 100, 2, new Date(T0));
    b.apply("sell", 100, 1.5, new Date(T0));
    expect(b.position(new Date(T0), 1.5).dailyPnlUsd).toBeCloseTo(-25);
    expect(b.position(new Date(T0 + 24 * H), 1.5).dailyPnlUsd).toBe(0);
    const path = join(await mkdtemp(join(tmpdir(), "trader-")), "state.json");
    await b.save(path);
    expect((await Book.load(path)).state).toEqual(JSON.parse(JSON.stringify(b.state)));
    expect((await Book.load(join(tmpdir(), "missing-trader-state.json"))).state.hbar).toBe(0);
  });
});

function harness(opts: { reply?: (args: Record<string, unknown>) => Record<string, unknown>; scheduleExecuted?: () => boolean; kill?: () => boolean } = {}) {
  let now = T0 + 0.5 * H + 60_000; // just after the commit deadline
  let outcomes: Record<string, boolean> = {};
  let roundNow: RoundInput | undefined = round;
  const posted: TraderTradeMessage[] = [];
  const toolCalls: Record<string, unknown>[] = [];
  const api: ToolRunner = {
    async run(_m, args) {
      toolCalls.push(args as Record<string, unknown>);
      const a = args as Record<string, unknown>;
      return JSON.stringify({
        raw: { status: "SUCCESS", ...(opts.reply?.(a) ?? { mode: a.schedule ? "scheduled" : "executed", transactionId: `tx${toolCalls.length}`, scheduleId: a.schedule ? "0.0.888" : undefined }) },
        humanMessage: "",
      });
    },
  };
  const book = new Book();
  const executor = new Executor({
    market: M,
    limits: limits(),
    dryRun: false,
    traderAccountId: "0.0.4242",
    vaultAccountId: "0.0.4343",
    api,
    quoter: priceQuoter(() => 2, M),
    sink: { post: async (m) => (posted.push(m), { sequenceNumber: posted.length }) },
  });
  const runner = new Runner({
    chainId: spec.id,
    topicId: "0.0.100",
    readRecords: async () => records(spec, outcomes),
    loadRound: async () => roundNow,
    resolverAccountId: RESOLVER,
    executor,
    hbarUsd: async () => 2,
    book,
    limits: () => limits({ killSwitch: opts.kill?.() ?? false }),
    now: () => new Date(now),
    scheduleStatus: async () => ({ executed: opts.scheduleExecuted?.() ?? false, deleted: false, expired: false }),
  });
  return {
    runner,
    book,
    posted,
    toolCalls,
    set: (o: { now?: number; outcomes?: Record<string, boolean>; round?: RoundInput | undefined }) => {
      if (o.now !== undefined) now = o.now;
      if (o.outcomes) outcomes = o.outcomes;
      if ("round" in o) roundNow = o.round;
    },
  };
}

describe("Runner: re-decides as upstream nodes resolve", () => {
  it("abstains, enters before the downstream window, then flips when the chain turns", async () => {
    const h = harness();
    const r1 = await h.runner.tick();
    expect(r1.report?.status).toBe("abstained");
    expect(h.posted.at(-1)).toMatchObject({ action: "abstain", code: "low_edge" });

    // Same state again: the abstention is not re-posted.
    const r2 = await h.runner.tick();
    expect(r2.skipped).toBe("unchanged");
    expect(h.posted).toHaveLength(1);

    // US2Y up resolves: P(HBAR down) 0.647 -> sell $73.50, which is above the $50 co-sign threshold.
    h.set({ now: T0 + 2 * H + 60_000, outcomes: { us2y_up: true } });
    const r3 = await h.runner.tick();
    expect(r3.decision).toMatchObject({ action: "sell", code: "enter" });
    expect(r3.report).toMatchObject({ status: "scheduled", scheduleId: "0.0.888" });
    expect(h.book.state.pending).toHaveLength(1);

    // Pending schedule counts as exposure: no second schedule while it awaits co-sign.
    const r4 = await h.runner.tick();
    expect(r4.decision.code).toBe("hold");
    expect(r4.position.exposureUsd).toBeCloseTo(-73.5);
    expect(h.toolCalls).toHaveLength(1);
  });

  it("posts nothing before the commit deadline, so the consensus is not published early", async () => {
    const h = harness();
    h.set({ now: T0 });
    const r = await h.runner.tick();
    expect(r.skipped).toBe("before_deadline");
    expect(h.posted).toHaveLength(0);
    expect(h.toolCalls).toHaveLength(0);
  });

  it("books a co-signed schedule once the mirror node shows it executed", async () => {
    let executed = false;
    const h = harness({ scheduleExecuted: () => executed });
    h.set({ now: T0 + 2 * H + 60_000, outcomes: { us2y_up: true } });
    await h.runner.tick();
    executed = true;
    await h.runner.tick();
    expect(h.book.state.pending).toHaveLength(0);
    expect(h.book.state.hbar).toBeCloseTo(-36.75);
  });

  it("exits before the HBAR window when DXY surprises", async () => {
    const h = harness();
    h.book.apply("sell", 40, 2, new Date(T0)); // already short $40
    h.set({ now: T0 + 3 * H + 60_000, outcomes: { us2y_up: true, dxy_up: false } });
    const r = await h.runner.tick();
    // P(HBAR down) falls to 0.29: target +105, capped at $100 per trade; $100 > $50 -> scheduled
    expect(r.decision).toMatchObject({ action: "buy", code: "flip" });
    expect(r.decision.sizeUsd).toBeCloseTo(100);
    expect(r.report?.status).toBe("scheduled");
  });

  it("books immediate fills and honours the kill switch on the next tick", async () => {
    let kill = false;
    const h = harness({ kill: () => kill });
    h.set({ now: T0 + 2 * H + 60_000, outcomes: { us2y_up: true } });
    // shrink the trade under the co-sign threshold by giving a smaller bankroll via an existing position
    h.book.apply("sell", 40, 2, new Date(T0));
    const r = await h.runner.tick();
    expect(r.decision.sizeUsd).toBeCloseTo(33.5);
    expect(r.report?.status).toBe("executed");
    expect(h.book.state.hbar).toBeCloseTo(-36.75);
    kill = true;
    const k = await h.runner.tick();
    expect(k.decision.code).toBe("kill_switch");
    expect(h.posted.at(-1)!.code).toBe("kill_switch");
  });

  it("abstains when the round has no consensus and rejects mismatched rounds", async () => {
    const h = harness();
    h.set({ round: { ...round, consensus: undefined } });
    expect((await h.runner.tick()).decision.code).toBe("invalid_forecast");
    h.set({ round: { ...round, chainId: "other" } });
    await expect(h.runner.tick()).rejects.toThrow(/round is for chain other/);
  });
});

describe("createSimTrader: in-process, posts real TradeMessages through an injected submit", () => {
  it("runs policy -> Agent Kit (dry run) -> TradeMessage on the sim topic, with paper fills", async () => {
    const topic: TopicRecord[] = records(spec, {});
    let now = T0 + 0.5 * H + 60_000;
    const submit = async (_topicId: string, msg: DominoMessage) => {
      const seq = topic.length + 1;
      topic.push({ sequenceNumber: seq, consensusTimestamp: `${1_800_000_000 + seq}.0`, payerAccountId: "0.0.9001", message: msg });
      return { sequenceNumber: seq };
    };
    const resolve = (nodeId: string, happened: boolean) =>
      topic.push({
        sequenceNumber: topic.length + 1,
        consensusTimestamp: `${1_800_000_000 + topic.length + 1}.0`,
        payerAccountId: RESOLVER,
        message: { type: "resolution", chainId: spec.id, nodeId, resolution: { status: "resolved", happened, detail: "sim" }, evidence: [] },
      });
    const lines: string[] = [];
    const trader = createSimTrader({
      chainId: spec.id,
      topicId: "0.0.sim",
      readRecords: async () => [...topic],
      loadRound: async () => round,
      submit,
      resolverAccountId: RESOLVER,
      hbarUsd: () => 2,
      now: () => new Date(now),
      log: (l) => lines.push(l),
    });
    const trades = () => topic.filter((r) => r.message.type === "trade").map((r) => r.message as TraderTradeMessage);

    await trader.tick();
    expect(trades()).toHaveLength(1);
    expect(trades()[0]).toMatchObject({ action: "abstain", code: "low_edge", status: "abstained" });

    resolve("us2y_up", true);
    now = T0 + 2 * H + 60_000;
    const r = await trader.tick();
    expect(r.report?.status).toBe("dry_run");
    expect(r.report?.bytesHex?.length).toBeGreaterThan(100); // built by Agent Kit, never sent
    expect(trades().at(-1)).toMatchObject({ action: "sell", code: "enter", status: "dry_run", dryRun: true, nodeId: "hbar_down", tokenIn: M.whbarTokenId });

    resolve("dxy_up", true);
    resolve("btc_down", true);
    resolve("hbar_down", true);
    now = T0 + 9 * H + 60_000;
    const exit = await trader.tick();
    expect(exit.decision).toMatchObject({ action: "buy", code: "exit" });
    expect(trades().at(-1)).toMatchObject({ action: "buy", code: "exit", status: "dry_run" });
    expect(lines.some((l) => l.includes("[dry_run]"))).toBe(true);
  });

  it("guard still blocks in the sim (kill switch)", async () => {
    const topic: TopicRecord[] = records(spec, { us2y_up: true });
    const trader = createSimTrader({
      chainId: spec.id,
      topicId: "0.0.sim",
      readRecords: async () => topic,
      loadRound: async () => round,
      submit: async (_t, msg) => (topic.push({ sequenceNumber: topic.length + 1, consensusTimestamp: "1.0", payerAccountId: "0.0.9001", message: msg }), { sequenceNumber: topic.length }),
      resolverAccountId: RESOLVER,
      hbarUsd: () => 2,
      now: () => new Date(T0 + 2 * H + 60_000),
      killSwitch: () => true,
    });
    const r = await trader.tick();
    expect(r.decision.code).toBe("kill_switch");
    expect((topic.at(-1)!.message as TraderTradeMessage).code).toBe("kill_switch");
  });
});
