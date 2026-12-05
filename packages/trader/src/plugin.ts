import {
  BaseQueryTool,
  BaseTransactionTool,
  handleTransaction,
  isReturnBytesMode,
  type Context,
  type ExecuteStrategyResult,
  type Plugin,
  type ReturnBytesResult,
} from "@hashgraph/hedera-agent-kit";
import {
  AccountId,
  Client,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  ScheduleCreateTransaction,
  Timestamp,
  Transaction,
  type Key,
} from "@hiero-ledger/sdk";
import { z } from "zod";
import type { SaucerSwapMarket } from "./config.js";
import { DOMINO_QUOTE_TOOL, DOMINO_SWAP_TOOL, type ProposedSwap } from "./guard.js";
import { encodeSwap, legs, type Quoter, type Side, type SwapCall } from "./saucerswap.js";

const uint = z.string().regex(/^\d+$/, "base units as a decimal string");

export const swapToolParameters = (_ctx: Context = {}) =>
  z.object({
    side: z.enum(["buy", "sell"]).describe("buy = USDC -> HBAR, sell = HBAR -> USDC"),
    amountIn: uint.describe("Exact input in base units (tinybar for HBAR, 6-decimal units for USDC)"),
    quotedAmountOut: uint.describe("Output from a fresh QuoterV2 quote, base units"),
    amountOutMin: uint.describe("Minimum output (slippage protection), base units; must be > 0"),
    notionalUsd: z.number().positive().describe("Trade size in USD, used by the risk guard"),
    schedule: z.boolean().default(false).describe("Create a scheduled transaction from the vault that needs the co-signer"),
    memo: z.string().max(100).optional(),
  });
export type SwapToolParams = z.input<ReturnType<typeof swapToolParameters>>;

export interface NormalisedSwap {
  guard: ProposedSwap;
  call: SwapCall;
  recipientId: string;
  scheduled: boolean;
  memo: string;
}

export interface SwapToolOptions {
  market: SaucerSwapMarket;
  traderAccountId: string;
  /** 2-of-2 vault account large trades are scheduled from. */
  vaultAccountId?: string;
  /** Admin key on created schedules so the trader can delete stale ones. */
  scheduleAdminKey?: Key;
  swapDeadlineSec: number;
  scheduleExpirySec: number;
  nowMs?: () => number;
}

/** Plain-JSON result of the swap tool (HederaAgentAPI.run JSON-stringifies it). */
export interface SwapToolRaw {
  status: string;
  mode: "executed" | "scheduled" | "bytes";
  transactionId: string;
  scheduleId?: string;
  txType?: string;
  bytesHex?: string;
  error?: string;
  errorCode?: string;
}

/**
 * SaucerSwap V2 exact-input swap as an Agent Kit transaction tool. Because it extends
 * BaseTransactionTool, Agent Kit runs every registered hook/policy (TradeGuardPolicy) before
 * the transaction is built, and the transaction goes through Agent Kit's mode strategy:
 * AUTONOMOUS signs and submits, RETURN_BYTES (dry run) freezes and returns bytes without sending.
 */
export class SaucerSwapSwapTool extends BaseTransactionTool {
  method = DOMINO_SWAP_TOOL;
  name = "Domino SaucerSwap swap";
  description =
    "Swap HBAR<->USDC on SaucerSwap V2 with a quoted minimum output. Trades above the co-sign threshold must set schedule=true; they are created as scheduled transactions from the vault and execute only after the co-signer signs.";
  parameters: z.ZodObject<any, any>;

  constructor(private readonly opts: SwapToolOptions) {
    super();
    this.parameters = swapToolParameters();
  }

  async normalizeParams(params: unknown, context: Context, _client: Client): Promise<NormalisedSwap> {
    const p = swapToolParameters(context).parse(params);
    const scheduled = p.schedule;
    if (scheduled && !this.opts.vaultAccountId) throw new Error("schedule=true needs a vault account (TRADER_VAULT_ID)");
    const recipientId = scheduled ? this.opts.vaultAccountId! : (context.accountId ?? this.opts.traderAccountId);
    const nowSec = Math.floor((this.opts.nowMs ?? Date.now)() / 1000);
    const deadlineSec = nowSec + (scheduled ? this.opts.scheduleExpirySec : this.opts.swapDeadlineSec);
    const amountIn = BigInt(p.amountIn);
    const quotedOut = BigInt(p.quotedAmountOut);
    const amountOutMin = BigInt(p.amountOutMin);
    const l = legs(p.side as Side, this.opts.market);
    const guard: ProposedSwap = {
      side: p.side as Side,
      tokenIn: l.tokenIn,
      tokenOut: l.tokenOut,
      amountIn,
      quotedOut,
      amountOutMin,
      notionalUsd: p.notionalUsd,
      scheduled,
      deadlineSec,
    };
    // An unprotected or empty swap is not encoded; the guard then reports why and coreAction refuses it.
    const call =
      amountIn > 0n && amountOutMin > 0n
        ? encodeSwap({ market: this.opts.market, side: guard.side, amountIn, amountOutMin, recipientId, deadlineSec })
        : { data: new Uint8Array(), payableTinybar: 0n, tokenIn: l.tokenIn, tokenOut: l.tokenOut };
    return { guard, call, recipientId, scheduled, memo: p.memo ?? `domino ${p.side} ${p.notionalUsd.toFixed(2)} USD` };
  }

  async coreAction(n: NormalisedSwap, _context: Context, _client: Client): Promise<Transaction> {
    if (n.call.data.length === 0) throw new Error("swap call was not encoded");
    const exec = new ContractExecuteTransaction()
      .setContractId(ContractId.fromString(this.opts.market.routerId))
      .setGas(this.opts.market.swapGas)
      .setFunctionParameters(n.call.data);
    if (n.call.payableTinybar > 0n) exec.setPayableAmount(Hbar.fromTinybars(n.call.payableTinybar.toString()));
    if (!n.scheduled) return exec.setTransactionMemo(n.memo);
    const schedule = new ScheduleCreateTransaction()
      .setScheduledTransaction(exec)
      .setPayerAccountId(AccountId.fromString(this.opts.vaultAccountId!))
      .setScheduleMemo(n.memo)
      .setExpirationTime(Timestamp.fromDate(new Date(n.guard.deadlineSec * 1000)))
      .setWaitForExpiry(false);
    if (this.opts.scheduleAdminKey) schedule.setAdminKey(this.opts.scheduleAdminKey);
    return schedule;
  }

  override async secondaryAction(tx: Transaction, client: Client, context: Context): Promise<{ raw: SwapToolRaw; humanMessage: string }> {
    const scheduled = tx instanceof ScheduleCreateTransaction;
    const res = await handleTransaction(tx, client, context);
    if (isReturnBytesMode(context.mode)) {
      const r = res as ReturnBytesResult;
      return {
        raw: { status: "SUCCESS", mode: "bytes", transactionId: r.transactionId, txType: r.type, bytesHex: Buffer.from(r.bytes).toString("hex") },
        humanMessage: `Built ${r.type} ${r.transactionId} without sending it.`,
      };
    }
    const e = res as ExecuteStrategyResult;
    const scheduleId = e.raw.scheduleId ? e.raw.scheduleId.toString() : undefined;
    return {
      raw: { status: e.raw.status, mode: scheduled ? "scheduled" : "executed", transactionId: e.raw.transactionId, scheduleId },
      humanMessage: scheduled
        ? `Created schedule ${scheduleId} (${e.raw.transactionId}); it executes once the co-signer signs.`
        : `Swap executed: ${e.raw.transactionId} (${e.raw.status}).`,
    };
  }
}

export const quoteToolParameters = (_ctx: Context = {}) =>
  z.object({
    side: z.enum(["buy", "sell"]).describe("buy = USDC -> HBAR, sell = HBAR -> USDC"),
    amountIn: uint.describe("Exact input in base units"),
  });

/** Read-only QuoterV2 quote as an Agent Kit query tool. */
export class SaucerSwapQuoteTool extends BaseQueryTool {
  method = DOMINO_QUOTE_TOOL;
  name = "Domino SaucerSwap quote";
  description = "Quote an exact-input HBAR<->USDC swap on SaucerSwap V2 (QuoterV2 via the mirror node). Sends nothing.";
  parameters: z.ZodObject<any, any>;

  constructor(
    private readonly market: SaucerSwapMarket,
    private readonly quoter: Quoter,
  ) {
    super();
    this.parameters = quoteToolParameters();
  }

  async normalizeParams(params: unknown, context: Context): Promise<{ side: Side; amountIn: bigint }> {
    const p = quoteToolParameters(context).parse(params);
    return { side: p.side as Side, amountIn: BigInt(p.amountIn) };
  }

  async coreAction(n: { side: Side; amountIn: bigint }): Promise<{ raw: { amountOut: string; tokenIn: string; tokenOut: string }; humanMessage: string }> {
    const l = legs(n.side, this.market);
    const out = await this.quoter.quote(l.tokenIn, l.tokenOut, n.amountIn);
    return {
      raw: { amountOut: out.toString(), tokenIn: l.tokenIn, tokenOut: l.tokenOut },
      humanMessage: `${n.amountIn} ${l.tokenIn} -> ${out} ${l.tokenOut}`,
    };
  }

  override async shouldSecondaryAction(): Promise<boolean> {
    return false;
  }
}

/** Agent Kit plugin exposing the guarded SaucerSwap quote and swap tools. */
export function dominoSaucerSwapPlugin(opts: SwapToolOptions & { quoter: Quoter }): Plugin {
  return {
    name: "domino-saucerswap",
    version: "0.1.0",
    description: "SaucerSwap V2 HBAR/USDC quote and slippage-protected swap for the Domino trading agent",
    tools: () => [new SaucerSwapQuoteTool(opts.market, opts.quoter), new SaucerSwapSwapTool(opts)],
  };
}
