import {
  AgentMode,
  HederaAgentAPI,
  ToolDiscovery,
  type Context,
} from "@hashgraph/hedera-agent-kit";
import { coreAccountPlugin } from "@hashgraph/hedera-agent-kit/plugins";
import { AccountId, Client, PrivateKey, type Key } from "@hiero-ledger/sdk";
import type { RiskLimits, SaucerSwapMarket } from "./config.js";
import {
  APPROVE_TOKEN_ALLOWANCE_TOOL,
  DOMINO_QUOTE_TOOL,
  DOMINO_SWAP_TOOL,
  TradeGuardPolicy,
  type GuardConfig,
  type GuardState,
} from "./guard.js";
import { buildTradeMessage, type DecisionSink, type ExecutionStatus, type TraderTradeMessage } from "./messages.js";
import { dominoSaucerSwapPlugin, type SwapToolParams, type SwapToolRaw } from "./plugin.js";
import type { TradeDecision } from "./policy.js";
import { legs, minOut, type Quoter } from "./saucerswap.js";

/** Anything that runs Agent Kit tools by method name (HederaAgentAPI, or a fake in tests). */
export interface ToolRunner {
  run(method: string, args: unknown): Promise<string>;
}

export interface ExecutorOptions {
  market: SaucerSwapMarket;
  limits: RiskLimits;
  /** Quote and build, never send (Agent Kit RETURN_BYTES mode). */
  dryRun: boolean;
  traderAccountId: string;
  vaultAccountId?: string;
  api: ToolRunner;
  quoter: Quoter;
  /** Where every decision is posted (the chain's HCS topic). */
  sink?: DecisionSink;
  /** Also post decisions in dry-run mode (default: no, dry run sends nothing at all). */
  postInDryRun?: boolean;
  /** Router allowance lookup (mirror node). Omit to skip the allowance pre-check. */
  allowance?: (ownerId: string, tokenId: string, spenderId: string) => Promise<bigint>;
  log?: (line: string) => void;
}

export interface ExecutionReport {
  decision: TradeDecision;
  status: ExecutionStatus;
  message: TraderTradeMessage;
  route?: "immediate" | "scheduled";
  amountIn?: bigint;
  quotedOut?: bigint;
  amountOutMin?: bigint;
  txId?: string;
  scheduleId?: string;
  /** Limits the guard (or a pre-check) said were violated. */
  violations?: string[];
  /** Frozen, unsigned transaction bytes in dry-run mode. */
  bytesHex?: string;
  posted?: { sequenceNumber: number };
  postError?: string;
}

interface ToolEnvelope<T = Record<string, unknown>> {
  raw?: T & { status?: string; error?: string; errorCode?: string };
  humanMessage?: string;
}

function parseEnvelope<T>(out: string): ToolEnvelope<T> {
  try {
    return JSON.parse(out) as ToolEnvelope<T>;
  } catch {
    return { raw: { status: "PARSE_ERROR", error: out } as T & { status: string; error: string } };
  }
}

const POLICY_BLOCK = /blocked by policy: [^:]+: (.*)$/;

/** Turns a TradeDecision into (at most) one guarded SaucerSwap transaction and one HCS message. */
export class Executor {
  constructor(private readonly o: ExecutorOptions) {}

  amountIn(d: TradeDecision, hbarUsd: number): bigint {
    if (d.action === "buy") return BigInt(Math.floor(d.sizeUsd * 10 ** this.o.market.usdcDecimals));
    return BigInt(Math.floor((d.sizeUsd / hbarUsd) * 1e8));
  }

  route(d: TradeDecision): "immediate" | "scheduled" {
    return d.sizeUsd > this.o.limits.coSignThresholdUsd ? "scheduled" : "immediate";
  }

  async execute(d: TradeDecision, ctx: { hbarUsd: number; fallbackNodeId?: string }): Promise<ExecutionReport> {
    const log = this.o.log ?? (() => {});
    const finish = async (status: ExecutionStatus, extra: Partial<ExecutionReport> & { note?: string; tokenIn?: string; tokenOut?: string } = {}) => {
      const message = buildTradeMessage(
        d,
        {
          status,
          tokenIn: extra.tokenIn,
          tokenOut: extra.tokenOut,
          amountIn: extra.amountIn,
          quotedOut: extra.quotedOut,
          amountOutMin: extra.amountOutMin,
          route: extra.route,
          txId: extra.txId,
          scheduleId: extra.scheduleId,
          dryRun: this.o.dryRun,
          note: extra.note,
        },
        ctx.fallbackNodeId,
      );
      const report: ExecutionReport = {
        decision: d,
        status,
        message,
        route: extra.route,
        amountIn: extra.amountIn,
        quotedOut: extra.quotedOut,
        amountOutMin: extra.amountOutMin,
        txId: extra.txId,
        scheduleId: extra.scheduleId,
        violations: extra.violations,
        bytesHex: extra.bytesHex,
      };
      if (this.o.sink && (!this.o.dryRun || this.o.postInDryRun)) {
        try {
          report.posted = await this.o.sink.post(message);
        } catch (err) {
          report.postError = err instanceof Error ? err.message : String(err);
          log(`failed to post decision to HCS: ${report.postError}`);
        }
      }
      return report;
    };

    if (d.action === "abstain") return finish("abstained");
    if (!(ctx.hbarUsd > 0)) return finish("blocked", { violations: ["no HBAR price"], note: "Blocked: no HBAR price to size the trade." });

    const m = this.o.market;
    const l = legs(d.action, m);
    const amountIn = this.amountIn(d, ctx.hbarUsd);
    const route = this.route(d);
    const base = { tokenIn: l.tokenIn, tokenOut: l.tokenOut, amountIn, route };
    if (amountIn <= 0n) return finish("blocked", { ...base, violations: ["amount rounds to zero"], note: "Blocked: amount rounds to zero base units." });

    let quotedOut: bigint;
    try {
      quotedOut = await this.o.quoter.quote(l.tokenIn, l.tokenOut, amountIn);
    } catch (err) {
      const e = err instanceof Error ? err.message : String(err);
      return finish("failed", { ...base, note: `Not sent: ${e}.` });
    }
    const amountOutMin = minOut(quotedOut, this.o.limits.slippageBps);
    const q = { ...base, quotedOut, amountOutMin };
    if (quotedOut <= 0n) return finish("blocked", { ...q, violations: ["empty quote"], note: "Blocked: the pool quoted zero output." });

    if (route === "scheduled" && !this.o.vaultAccountId) {
      const v = [`$${d.sizeUsd.toFixed(2)} is above the co-sign threshold but no vault account is configured`];
      return finish("blocked", { ...q, violations: v, note: `Blocked: ${v[0]}.` });
    }

    // Token input needs a router allowance (HTS security model). HBAR input does not.
    if (!l.hbarIn && this.o.allowance) {
      const owner = route === "scheduled" ? this.o.vaultAccountId! : this.o.traderAccountId;
      let have: bigint;
      try {
        have = await this.o.allowance(owner, l.tokenIn, m.routerId);
      } catch (err) {
        return finish("failed", { ...q, note: `Not sent: allowance lookup failed (${err instanceof Error ? err.message : String(err)}).` });
      }
      if (have < amountIn) {
        if (route === "scheduled") {
          const v = [`vault ${owner} router allowance ${have} < ${amountIn} on ${l.tokenIn}; the co-signer must approve a standing allowance`];
          return finish("blocked", { ...q, violations: v, note: `Blocked: ${v[0]}.` });
        }
        if (!this.o.dryRun) {
          const display = Number(amountIn) / 10 ** m.usdcDecimals;
          const env = parseEnvelope(
            await this.o.api.run(APPROVE_TOKEN_ALLOWANCE_TOOL, {
              spenderAccountId: m.routerId,
              tokenApprovals: [{ tokenId: l.tokenIn, amount: display }],
              transactionMemo: "domino trader router allowance",
            }),
          );
          if (env.raw?.status !== "SUCCESS") {
            const err = env.raw?.error ?? env.humanMessage ?? "approval failed";
            const blocked = POLICY_BLOCK.exec(err);
            return finish(blocked ? "blocked" : "failed", {
              ...q,
              violations: blocked ? blocked[1]!.split("; ") : undefined,
              note: blocked ? `Blocked by trade guard: ${blocked[1]}.` : `Not sent: router approval failed (${err}).`,
            });
          }
          log(`approved ${display} of ${l.tokenIn} for router ${m.routerId}`);
        }
      }
    }

    const params: SwapToolParams = {
      side: d.action,
      amountIn: amountIn.toString(),
      quotedAmountOut: quotedOut.toString(),
      amountOutMin: amountOutMin.toString(),
      notionalUsd: d.sizeUsd,
      schedule: route === "scheduled",
      memo: `domino ${d.chainId} ${d.nodeId ?? ""} ${d.code}`.slice(0, 100),
    };
    const env = parseEnvelope<SwapToolRaw>(await this.o.api.run(DOMINO_SWAP_TOOL, params));
    const raw = env.raw;
    if (!raw || raw.status !== "SUCCESS") {
      const err = raw?.error ?? env.humanMessage ?? "swap failed";
      const blocked = POLICY_BLOCK.exec(err);
      if (blocked) {
        return finish("blocked", { ...q, violations: blocked[1]!.split("; "), note: `Blocked by trade guard: ${blocked[1]}.` });
      }
      return finish("failed", { ...q, txId: raw?.transactionId, note: `Failed: ${raw?.errorCode ?? err}.` });
    }
    if (raw.mode === "bytes") {
      return finish("dry_run", {
        ...q,
        bytesHex: raw.bytesHex,
        note: `Dry run: quoted ${quotedOut} out, min ${amountOutMin}, ${route}; nothing was sent.`,
      });
    }
    if (raw.mode === "scheduled") {
      return finish("scheduled", {
        ...q,
        txId: raw.transactionId,
        scheduleId: raw.scheduleId,
        note: `Scheduled as ${raw.scheduleId}; it executes only after the co-signer signs.`,
      });
    }
    return finish("executed", { ...q, txId: raw.transactionId });
  }
}

/** Parse a DER, or else ECDSA, private key string. */
export function parsePrivateKey(text: string): PrivateKey {
  return /^30[0-9a-fA-F]+$/.test(text) ? PrivateKey.fromStringDer(text) : PrivateKey.fromStringECDSA(text);
}

export interface AgentKitSetup {
  network: "testnet" | "mainnet";
  traderAccountId: string;
  traderKey: PrivateKey;
  market: SaucerSwapMarket;
  limits: RiskLimits;
  vaultAccountId?: string;
  quoter: Quoter;
  dryRun: boolean;
  swapDeadlineSec: number;
  scheduleExpirySec: number;
  /** Live state for the guard: kill switch, exposure, daily P&L. */
  guardState: () => GuardState | Promise<GuardState>;
  /** Optional client override (tests). */
  client?: Client;
  /** Clock for router deadlines and schedule expiry (defaults to Date.now; the sim injects its clock). */
  nowMs?: () => number;
  /** Do not schedule background address-book updates (sim / tests / dry runs with no network). */
  offline?: boolean;
}

/**
 * Hedera Agent Kit v4 setup: core account plugin (only its token-allowance tool is loaded) plus the
 * Domino SaucerSwap plugin, with TradeGuardPolicy registered as a context hook so it runs inside
 * every swap/approval tool before the transaction is built. Dry run uses RETURN_BYTES mode:
 * transactions are frozen and returned, never signed or submitted.
 */
export function createAgentKit(s: AgentKitSetup): { api: HederaAgentAPI; guard: TradeGuardPolicy; client: Client } {
  const opts = { scheduleNetworkUpdate: !s.offline };
  const client = s.client ?? (s.network === "mainnet" ? Client.forMainnet(opts) : Client.forTestnet(opts));
  client.setOperator(AccountId.fromString(s.traderAccountId), s.traderKey);
  const guardCfg: GuardConfig = {
    limits: s.limits,
    allowlist: [s.market.whbarTokenId, s.market.usdcTokenId],
    routerId: s.market.routerId,
    usdcTokenId: s.market.usdcTokenId,
    usdcDecimals: s.market.usdcDecimals,
    maxDeadlineSec: Math.max(s.swapDeadlineSec, s.scheduleExpirySec),
  };
  const guard = new TradeGuardPolicy(guardCfg, s.guardState);
  const context: Context = {
    accountId: s.traderAccountId,
    mode: s.dryRun ? AgentMode.RETURN_BYTES : AgentMode.AUTONOMOUS,
    hooks: [guard],
  };
  const plugin = dominoSaucerSwapPlugin({
    market: s.market,
    traderAccountId: s.traderAccountId,
    vaultAccountId: s.vaultAccountId,
    scheduleAdminKey: s.traderKey.publicKey as Key,
    swapDeadlineSec: s.swapDeadlineSec,
    scheduleExpirySec: s.scheduleExpirySec,
    nowMs: s.nowMs,
    quoter: s.quoter,
  });
  const configuration = {
    plugins: [coreAccountPlugin, plugin],
    tools: [APPROVE_TOKEN_ALLOWANCE_TOOL, DOMINO_QUOTE_TOOL, DOMINO_SWAP_TOOL],
    context,
  };
  const tools = ToolDiscovery.createFromConfiguration(configuration).getAllTools(context, configuration);
  return { api: new HederaAgentAPI(client, context, tools), guard, client };
}
