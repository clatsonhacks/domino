import { decodeMessage, encodeMessage, submit, type TradeMessage } from "@domino/hedera";
import type { TradeDecision } from "./policy.js";

/** How a decision ended. */
export type ExecutionStatus = "abstained" | "dry_run" | "executed" | "scheduled" | "blocked" | "failed";

/**
 * TradeMessage as posted by this trader. The base fields are the @domino/hedera TradeMessage;
 * the extra fields are optional, ignored by the ledger, and let anyone audit the decision
 * (what was quoted, the minimum accepted, how it was routed, and the schedule awaiting co-sign).
 */
export type TraderTradeMessage = TradeMessage & {
  code?: string;
  status?: ExecutionStatus;
  marketProbability?: number;
  edge?: number;
  sizeUsd?: number;
  targetExposureUsd?: number;
  quotedOut?: string;
  amountOutMin?: string;
  route?: "immediate" | "scheduled";
  scheduleId?: string;
  dryRun?: boolean;
};

/** HCS chunks are 1024 bytes and the topic allows up to 20; keep reasons short anyway. */
const MAX_REASON = 480;
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export function buildTradeMessage(
  d: TradeDecision,
  exec: {
    status: ExecutionStatus;
    tokenIn?: string;
    tokenOut?: string;
    amountIn?: bigint;
    quotedOut?: bigint;
    amountOutMin?: bigint;
    route?: "immediate" | "scheduled";
    txId?: string;
    scheduleId?: string;
    dryRun?: boolean;
    /** Appended to the policy's reason, e.g. why the guard blocked the trade. */
    note?: string;
  },
  fallbackNodeId = "none",
): TraderTradeMessage {
  let reason = exec.note ? `${d.reason} ${exec.note}` : d.reason;
  if (reason.length > MAX_REASON) reason = `${reason.slice(0, MAX_REASON - 1)}…`;
  const traded = d.action !== "abstain";
  const msg: TraderTradeMessage = {
    type: "trade",
    chainId: d.chainId,
    nodeId: d.nodeId ?? fallbackNodeId,
    action: d.action,
    reason,
    probability: round(d.probability ?? 0),
    code: d.code,
    status: exec.status,
    marketProbability: d.marketProbability === null ? undefined : round(d.marketProbability),
    edge: d.edge === null ? undefined : round(d.edge),
    sizeUsd: traded ? round(d.sizeUsd, 2) : undefined,
    targetExposureUsd: round(d.targetExposureUsd, 2),
    tokenIn: traded ? exec.tokenIn : undefined,
    tokenOut: traded ? exec.tokenOut : undefined,
    amountIn: traded && exec.amountIn !== undefined ? exec.amountIn.toString() : undefined,
    quotedOut: exec.quotedOut?.toString(),
    amountOutMin: exec.amountOutMin?.toString(),
    route: exec.route,
    txId: exec.txId,
    scheduleId: exec.scheduleId,
    dryRun: exec.dryRun ? true : undefined,
  };
  // Round-trip through the shared codec so a malformed message fails here, not on HCS.
  const back = decodeMessage(encodeMessage(msg));
  if (!back || back.type !== "trade") throw new Error("trade message does not round-trip");
  return msg;
}

/** Where decisions are recorded (the chain's HCS topic in production). */
export interface DecisionSink {
  post(msg: TraderTradeMessage): Promise<{ sequenceNumber: number }>;
}

/** Post to the chain's HCS topic through @domino/hedera (`submit` encodes with canonical JSON). */
export function hcsSink(client: Parameters<typeof submit>[0], topicId: string): DecisionSink {
  return { post: (msg) => submit(client, topicId, msg) };
}
