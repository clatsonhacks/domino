import { getAddress, type Hex } from "viem";
import type { PayoutRequestView, PayoutRecord, RequestState, VaultSnapshot, BloxTxStatus } from "./types.js";
import type { PayoutCall } from "./vault.js";

export type PreflightCode =
  | "ZERO_AMOUNT"
  | "NOT_PAYEE"
  | "OVER_PAYOUT_CAP"
  | "OVER_EPOCH_CAP_ALWAYS"
  | "ALREADY_PAID"
  | "ALREADY_REQUESTED";

export type PreflightWarning = "EPOCH_CAP_NOW" | "LOW_BALANCE";

export interface PreflightResult {
  ok: boolean;
  /** Hard failures: the vault would revert at execution whatever happens before approval. */
  rejections: { code: PreflightCode; detail: string }[];
  /**
   * Soft failures: would revert if executed now, but may clear before the timelock ends
   * (a new epoch starts, the vault is topped up). The request is still made.
   */
  warnings: { code: PreflightWarning; detail: string }[];
}

export interface PreflightContext {
  vault: VaultSnapshot;
  paid: boolean;
  /** Pending / completed Account records for the same grade. */
  existing: readonly PayoutRecord[];
  /** Sum of amounts in still-pending payout requests (claims on the balance). */
  pendingUnits: bigint;
}

/**
 * Mirrors `PayoutVault.payout` checks, in the same order, so obviously bad payouts are classified
 * as rejected before any gas is spent. The vault remains the authority: anything this misses
 * reverts on-chain and the Account records the request as FAILED.
 */
export function preflight(call: PayoutCall, ctx: PreflightContext): PreflightResult {
  const rejections: PreflightResult["rejections"] = [];
  const warnings: PreflightResult["warnings"] = [];
  const { vault } = ctx;

  if (call.amountUnits === 0n) rejections.push({ code: "ZERO_AMOUNT", detail: "amount is zero" });
  if (!vault.payees[getAddress(call.payee)]) {
    rejections.push({ code: "NOT_PAYEE", detail: `${call.payee} is not a registered payee` });
  }
  if (call.amountUnits > vault.perPayoutCap) {
    rejections.push({ code: "OVER_PAYOUT_CAP", detail: `${call.amountUnits} > per-payout cap ${vault.perPayoutCap}` });
  }
  if (call.amountUnits > vault.epochCap) {
    rejections.push({ code: "OVER_EPOCH_CAP_ALWAYS", detail: `${call.amountUnits} > epoch cap ${vault.epochCap}` });
  }
  if (ctx.paid) rejections.push({ code: "ALREADY_PAID", detail: "grade already paid by the vault" });
  const live = ctx.existing.filter((r) => r.status === "PENDING" || r.status === "EXECUTING" || r.status === "COMPLETED");
  if (!ctx.paid && live.length > 0) {
    rejections.push({
      code: "ALREADY_REQUESTED",
      detail: `grade already has request #${live.map((r) => r.txId).join(", #")} (${live.map((r) => r.status).join(", ")})`,
    });
  }

  if (vault.paidInCurrentEpoch + call.amountUnits > vault.epochCap) {
    warnings.push({
      code: "EPOCH_CAP_NOW",
      detail: `current epoch would reach ${vault.paidInCurrentEpoch + call.amountUnits} > ${vault.epochCap}; may clear after the timelock`,
    });
  }
  if (vault.balance < ctx.pendingUnits + call.amountUnits) {
    warnings.push({
      code: "LOW_BALANCE",
      detail: `vault holds ${vault.balance}, pending claims ${ctx.pendingUnits} + this ${call.amountUnits}`,
    });
  }
  return { ok: rejections.length === 0, rejections, warnings };
}

export function formatRejections(result: PreflightResult): string {
  return result.rejections.map((r) => `${r.code}: ${r.detail}`).join("; ");
}

/** Maps an Account TxRecord (plus any decoded revert) to a request state. */
export function requestStateOf(record: PayoutRecord, now: bigint, failureReason?: string): RequestState {
  switch (record.status) {
    case "PENDING":
      return { kind: "pending", releaseTime: record.releaseTime, ready: now >= record.releaseTime };
    case "EXECUTING":
    case "PROCESSING_PAYMENT":
      return { kind: "executing" };
    case "COMPLETED":
      return { kind: "completed" };
    case "CANCELLED":
      return { kind: "cancelled" };
    case "FAILED":
      return { kind: "rejected", reason: failureReason ?? "vault reverted (reason not found)", onChain: true };
    default:
      return { kind: "rejected", reason: `unknown record status ${record.status}`, onChain: true };
  }
}

/** The PayoutMessage status vocabulary posted to HCS. */
export type PayoutStatus = "requested" | "approved" | "executed" | "rejected" | "cancelled";

export function payoutStatusOf(state: RequestState): PayoutStatus {
  switch (state.kind) {
    case "pending":
      return "requested";
    case "executing":
      return "approved";
    case "completed":
      return "executed";
    case "cancelled":
      return "cancelled";
    case "rejected":
      return "rejected";
  }
}

const STATUS_NAMES: readonly BloxTxStatus[] = [
  "UNDEFINED",
  "PENDING",
  "EXECUTING",
  "PROCESSING_PAYMENT",
  "CANCELLED",
  "COMPLETED",
  "FAILED",
];

export function bloxStatusName(code: number | bigint): BloxTxStatus {
  return STATUS_NAMES[Number(code)] ?? "UNDEFINED";
}

export function describeState(view: Pick<PayoutRequestView, "state">): string {
  const s = view.state;
  switch (s.kind) {
    case "pending":
      return s.ready
        ? `pending, release time passed (${new Date(Number(s.releaseTime) * 1000).toISOString()}) - ready to approve`
        : `pending, held by timelock until ${new Date(Number(s.releaseTime) * 1000).toISOString()}`;
    case "rejected":
      return `rejected${s.onChain ? " on-chain" : " (preflight)"}: ${s.reason}`;
    default:
      return s.kind;
  }
}

export const isHex32 = (v: string): v is Hex => /^0x[0-9a-fA-F]{64}$/.test(v);
