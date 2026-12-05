import { PrivateKey } from "@hiero-ledger/sdk";
import type { RoundResult } from "@domino/agents";
import { buildLedger, type DominoMessage, type TopicRecord } from "@domino/hedera";
import { Book } from "./book.js";
import {
  DEFAULT_INSTRUMENTS,
  RiskLimits,
  SAUCERSWAP_TESTNET,
  type InstrumentMap,
  type RiskLimitsInput,
  type SaucerSwapMarket,
} from "./config.js";
import { createAgentKit, Executor, type ExecutionReport } from "./executor.js";
import type { GuardState } from "./guard.js";
import { decide, type PositionState, type TradeDecision } from "./policy.js";
import type { Quoter } from "./saucerswap.js";

/** The parts of a RoundResult the trader needs. */
export type RoundInput = Pick<RoundResult, "chainId" | "consensus" | "baseline" | "disagreement">;

/** Anything that turns a decision into (at most) one transaction and one HCS message. */
export interface DecisionExecutor {
  execute(d: TradeDecision, ctx: { hbarUsd: number; fallbackNodeId?: string }): Promise<ExecutionReport>;
}

export interface RunnerDeps {
  chainId: string;
  topicId: string;
  /** Reads the chain's topic (mirror node in production, in-memory HCS in the sim). */
  readRecords: (topicId: string) => Promise<TopicRecord[]>;
  /** Latest round result (re-read every tick so a fresh round is picked up). */
  loadRound: () => Promise<RoundInput | undefined>;
  resolverAccountId: string;
  executor: DecisionExecutor;
  /** HBAR price in USD(C), e.g. from a SaucerSwap quote. */
  hbarUsd: () => Promise<number>;
  book: Book;
  saveBook?: (book: Book) => Promise<void>;
  /** Live limits (re-read each tick so the kill switch takes effect immediately). */
  limits: () => RiskLimits;
  now?: () => Date;
  /** Mirror-node schedule status, to book co-signed trades once they execute. */
  scheduleStatus?: (scheduleId: string) => Promise<{ executed: boolean; deleted: boolean; expired: boolean }>;
  /** Book dry-run decisions as paper fills (sim / paper trading). */
  paperTrade?: boolean;
  instruments?: InstrumentMap;
  targetNodeId?: string;
  log?: (line: string) => void;
}

export interface TickResult {
  decision: TradeDecision;
  /** Undefined when an unchanged abstention was not re-posted. */
  report?: ExecutionReport;
  skipped?: "unchanged" | "before_deadline";
  hbarUsd: number;
  position: PositionState;
}

const DEDUPE: ReadonlySet<string> = new Set(["abstained", "blocked", "dry_run"]);

/**
 * Re-decides on every tick: rebuild the ledger from the topic (so new resolutions flow into the
 * propagated probabilities), decide, execute or dry-run, book the result. Identical consecutive
 * abstentions / blocks are posted once, not every tick.
 */
export class Runner {
  private lastPrice = 0;
  private lastStatus: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(private readonly d: RunnerDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  private pendingExposureUsd(): number {
    return this.d.book.state.pending.reduce((s, p) => s + (p.side === "buy" ? p.notionalUsd : -p.notionalUsd), 0);
  }

  /** Position including scheduled trades awaiting co-sign, so they are not scheduled twice. */
  position(now: Date, price: number): PositionState {
    const p = this.d.book.position(now, price);
    return { exposureUsd: p.exposureUsd + this.pendingExposureUsd(), dailyPnlUsd: p.dailyPnlUsd };
  }

  /** Live state for the Agent Kit guard, read at the moment a tool runs. */
  guardState(killSwitch: () => boolean): () => GuardState {
    return () => {
      const now = this.now();
      const pos = this.lastPrice > 0 ? this.position(now, this.lastPrice) : { exposureUsd: this.pendingExposureUsd(), dailyPnlUsd: 0 };
      return { killSwitch: killSwitch(), exposureUsd: pos.exposureUsd, dailyPnlUsd: pos.dailyPnlUsd, nowSec: Math.floor(now.getTime() / 1000) };
    };
  }

  private async settlePending(now: Date): Promise<void> {
    if (!this.d.scheduleStatus) return;
    const keep = [];
    for (const p of this.d.book.state.pending) {
      try {
        const s = await this.d.scheduleStatus(p.scheduleId);
        if (s.executed) {
          this.d.book.apply(p.side, p.notionalUsd, p.price, now);
          this.d.log?.(`schedule ${p.scheduleId} executed after co-sign; booked ${p.side} $${p.notionalUsd.toFixed(2)}`);
        } else if (s.deleted || s.expired) {
          this.d.log?.(`schedule ${p.scheduleId} ${s.deleted ? "deleted" : "expired"} without co-sign; dropped`);
        } else keep.push(p);
      } catch {
        keep.push(p);
      }
    }
    this.d.book.state.pending = keep;
  }

  async tick(): Promise<TickResult> {
    const now = this.now();
    const records = await this.d.readRecords(this.d.topicId);
    // Commits/reveals are irrelevant to the trader; only the spec and resolutions are used.
    const ledger = buildLedger(records, { resolverAccountId: this.d.resolverAccountId, agentAccounts: {} });
    const spec = ledger.spec;
    if (spec.id !== this.d.chainId) throw new Error(`topic ${this.d.topicId} holds chain ${spec.id}, not ${this.d.chainId}`);
    // Trade messages carry the desk's consensus probability. Posting one before the commit
    // deadline would publish the forecast while agents can still copy it, so stay silent until then.
    if (now.getTime() < Date.parse(spec.commitDeadline)) {
      const position = this.position(now, this.lastPrice || 1);
      return {
        decision: {
          action: "abstain",
          code: "invalid_forecast",
          reason: "Commits are still open, so the desk's forecast is not acted on or published yet.",
          chainId: spec.id,
          nodeId: null,
          probability: null,
          marketProbability: null,
          edge: null,
          kelly: null,
          currentExposureUsd: position.exposureUsd,
          targetExposureUsd: position.exposureUsd,
          sizeUsd: 0,
          reduceOnly: false,
        },
        skipped: "before_deadline",
        hbarUsd: this.lastPrice,
        position,
      };
    }
    const round = await this.d.loadRound();
    if (round && round.chainId !== spec.id) throw new Error(`round is for chain ${round.chainId}, not ${spec.id}`);

    const price = await this.d.hbarUsd();
    if (price > 0) this.lastPrice = price;
    await this.settlePending(now);
    const limits = this.d.limits();
    const position = this.position(now, this.lastPrice || 1);
    const root = spec.nodes.find((n) => n.parent === null)!;

    const decision: TradeDecision = round?.consensus
      ? decide({
          spec,
          consensus: round.consensus,
          baseline: round.baseline,
          disagreement: round.disagreement,
          outcomes: ledger.outcomes,
          unresolved: ledger.unresolved,
          now,
          position,
          limits,
          instruments: this.d.instruments ?? DEFAULT_INSTRUMENTS,
          targetNodeId: this.d.targetNodeId,
        })
      : {
          action: "abstain",
          code: "invalid_forecast",
          reason: "No consensus forecast is available for this chain yet, so nothing is traded.",
          chainId: spec.id,
          nodeId: null,
          probability: null,
          marketProbability: null,
          edge: null,
          kelly: null,
          currentExposureUsd: position.exposureUsd,
          targetExposureUsd: position.exposureUsd,
          sizeUsd: 0,
          reduceOnly: false,
        };

    const fingerprint = JSON.stringify({
      a: decision.action,
      c: decision.code,
      n: decision.nodeId,
      s: Math.round(decision.sizeUsd),
      o: ledger.outcomes,
      u: ledger.unresolved.map((u) => u.nodeId),
      k: limits.killSwitch,
    });
    if (fingerprint === this.d.book.state.lastFingerprint && this.lastStatus !== undefined && DEDUPE.has(this.lastStatus)) {
      return { decision, skipped: "unchanged", hbarUsd: price, position };
    }

    const report = await this.d.executor.execute(decision, { hbarUsd: price, fallbackNodeId: root.id });
    this.lastStatus = report.status;
    this.d.book.state.lastFingerprint = fingerprint;
    if (decision.action !== "abstain") {
      if (report.status === "executed" || (report.status === "dry_run" && this.d.paperTrade)) {
        this.d.book.apply(decision.action, decision.sizeUsd, price, now);
      } else if (report.status === "scheduled" && report.scheduleId) {
        this.d.book.state.pending.push({
          scheduleId: report.scheduleId,
          side: decision.action,
          notionalUsd: decision.sizeUsd,
          price,
          createdAt: now.toISOString(),
        });
      }
    }
    await this.d.saveBook?.(this.d.book);
    this.d.log?.(`[${report.status}] ${report.message.reason}${report.txId ? ` tx ${report.txId}` : ""}${report.scheduleId ? ` schedule ${report.scheduleId}` : ""}`);
    return { decision, report, hbarUsd: price, position };
  }

  /** Tick now and then every intervalMs until stop(). Ticks never overlap. */
  start(intervalMs: number): void {
    const run = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.tick();
      } catch (err) {
        this.d.log?.(`tick failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.running = false;
      }
    };
    void run();
    this.timer = setInterval(run, intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}

/** Deterministic quoter at a given HBAR/USD price, minus the pool fee (sim and tests). */
export function priceQuoter(price: () => number, market: SaucerSwapMarket = SAUCERSWAP_TESTNET): Quoter {
  return {
    async quote(tokenIn, tokenOut, amountIn) {
      const p = price();
      const feeKeep = 1 - market.poolFee / 1e6;
      const usdcScale = 10 ** market.usdcDecimals;
      if (tokenIn === market.whbarTokenId && tokenOut === market.usdcTokenId) {
        return BigInt(Math.floor((Number(amountIn) / 1e8) * p * feeKeep * usdcScale));
      }
      if (tokenIn === market.usdcTokenId && tokenOut === market.whbarTokenId) {
        return BigInt(Math.floor((Number(amountIn) / usdcScale / p) * feeKeep * 1e8));
      }
      throw new Error(`no pool for ${tokenIn} -> ${tokenOut}`);
    },
  };
}

export interface SimTraderOptions {
  chainId: string;
  topicId: string;
  readRecords: (topicId: string) => Promise<TopicRecord[]>;
  loadRound: () => Promise<RoundInput | undefined>;
  /** HcsWriter-like submit: how the sim posts the trader's TradeMessages. */
  submit: (topicId: string, msg: DominoMessage) => Promise<{ sequenceNumber: number }>;
  resolverAccountId: string;
  hbarUsd: () => number | Promise<number>;
  limits?: Partial<RiskLimitsInput>;
  traderAccountId?: string;
  market?: SaucerSwapMarket;
  now?: () => Date;
  killSwitch?: () => boolean;
  log?: (line: string) => void;
}

export const SIM_LIMITS: RiskLimitsInput = {
  bankrollUsd: 1000,
  maxNotionalPerTradeUsd: 150,
  maxPositionUsd: 250,
  dailyLossLimitUsd: 100,
  coSignThresholdUsd: 100,
  minTimeBeforeWindowSec: 30,
  unresolvedGraceSec: 120,
};

/**
 * In-process trader for the local simulation: the real policy, the real Agent Kit pipeline
 * (plugin + TradeGuardPolicy hook) in RETURN_BYTES mode with an offline client, a price-based
 * quoter, and the sim's HCS submit as the decision sink. Nothing touches a network; every
 * decision is posted to the chain topic as a real TradeMessage and booked as a paper fill.
 * No vault is configured, so trades above the co-sign threshold are reported as blocked.
 */
export function createSimTrader(o: SimTraderOptions): Runner {
  const market = o.market ?? SAUCERSWAP_TESTNET;
  const limits = RiskLimits.parse({ ...SIM_LIMITS, ...o.limits });
  const traderAccountId = o.traderAccountId ?? "0.0.9001";
  const book = new Book();
  let price = 0;
  const priceNow = async () => {
    price = await o.hbarUsd();
    return price;
  };
  const quoter = priceQuoter(() => price, market);
  const killSwitch = o.killSwitch ?? (() => false);
  // The guard needs the runner's live state; bind it lazily.
  let runner: Runner | undefined;
  const { api } = createAgentKit({
    network: "testnet",
    traderAccountId,
    traderKey: PrivateKey.generateECDSA(),
    market,
    limits,
    quoter,
    dryRun: true,
    offline: true,
    swapDeadlineSec: 120,
    scheduleExpirySec: 900,
    nowMs: () => (o.now?.() ?? new Date()).getTime(),
    guardState: () => runner!.guardState(killSwitch)(),
  });
  const executor = new Executor({
    market,
    limits,
    dryRun: true,
    postInDryRun: true,
    traderAccountId,
    api,
    quoter,
    sink: { post: (msg) => o.submit(o.topicId, msg) },
    log: o.log,
  });
  runner = new Runner({
    chainId: o.chainId,
    topicId: o.topicId,
    readRecords: o.readRecords,
    loadRound: o.loadRound,
    resolverAccountId: o.resolverAccountId,
    executor,
    hbarUsd: priceNow,
    book,
    limits: () => ({ ...limits, killSwitch: limits.killSwitch || killSwitch() }),
    now: o.now,
    paperTrade: true,
    log: o.log,
  });
  return runner;
}
