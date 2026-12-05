import { getAddress, isAddress, type Address } from "viem";
import type { GradeMessage, PayoutMessage } from "@domino/hedera";
import type { TreasuryClient } from "./client.js";
import { formatRejections, payoutStatusOf, requestStateOf, type PayoutStatus } from "./preflight.js";
import { describeVaultRevert, gradeIdOf } from "./vault.js";
import type { StateEntry } from "./state.js";

/** A grade read from HCS. The caller has already checked it was posted by the grader account. */
export interface GradeInput {
  grade: GradeMessage;
  /** Topic the grade was posted to (part of the vault's one-payout-per-grade key). */
  hcsTopicId: string;
  /** HCS sequence number of the grade message. */
  sequenceNumber: number;
}

export interface RelayOptions {
  /** agentId -> EVM payee, from the agent's self-registration on the registry topic. */
  payeeOf: (agentId: string) => Address | string | undefined;
  /** Compute decisions and messages without sending transactions. */
  dryRun?: boolean;
}

export interface RelayResult {
  /** Messages to post to the chain's HCS topic, in order. */
  messages: PayoutMessage[];
  skipped: { gradeSeq: number; agentId: string; reason: string }[];
}

const TRANSIENT = new Set(["NOT_PAYEE"]);

/**
 * Turns graded forecasts into payout requests on the governed Account. Idempotent:
 *  - a grade the vault already paid (`vault.paid(gradeId)`) or that already has a live request on
 *    the Account is never requested again, even if the local state file is lost;
 *  - a grade already handled in a previous run produces no new message unless its outcome changed.
 * Preflight rejections cost no gas and are reported as `rejected` (without an EVM hash).
 */
export async function relayGrades(client: TreasuryClient, inputs: readonly GradeInput[], opts: RelayOptions): Promise<RelayResult> {
  const messages: PayoutMessage[] = [];
  const skipped: RelayResult["skipped"] = [];
  let records = await client.chain.listPayoutRecords();

  for (const { grade, hcsTopicId, sequenceNumber } of inputs) {
    const base = { gradeSeq: sequenceNumber, agentId: grade.agentId };
    if (grade.type !== "grade") {
      skipped.push({ ...base, reason: "not a grade message" });
      continue;
    }
    if (!/^\d+$/.test(grade.rewardUnits)) {
      skipped.push({ ...base, reason: `invalid rewardUnits ${grade.rewardUnits}` });
      continue;
    }
    const amountUnits = BigInt(grade.rewardUnits);
    if (amountUnits === 0n) {
      skipped.push({ ...base, reason: "no reward earned" });
      continue;
    }
    const rawPayee = opts.payeeOf(grade.agentId);
    if (!rawPayee || !isAddress(rawPayee, { strict: false })) {
      skipped.push({ ...base, reason: "agent has no registered EVM payee" });
      continue;
    }
    const payee = getAddress(rawPayee);
    const gradeId = gradeIdOf(hcsTopicId, sequenceNumber);
    const prior = client.store.get(gradeId);
    const onChain = records.filter((r) => r.gradeId === gradeId);
    const live = onChain.find((r) => r.status === "PENDING" || r.status === "EXECUTING" || r.status === "COMPLETED");

    if (live || (await client.chain.isPaid(gradeId))) {
      if (!prior) {
        // Lost/foreign state: adopt the on-chain record silently (its message was posted before).
        const status: PayoutStatus = live ? payoutStatusOf(requestStateOf(live, 0n)) : "executed";
        client.store.upsert(entry(grade, hcsTopicId, sequenceNumber, gradeId, payee, amountUnits, status, { txId: live?.txId.toString() }));
      }
      skipped.push({ ...base, reason: live ? `already requested (#${live.txId}, ${live.status})` : "already paid" });
      continue;
    }
    if (prior && prior.status !== "rejected" && prior.status !== "cancelled") {
      skipped.push({ ...base, reason: `already ${prior.status}` });
      continue;
    }
    // A vault revert at execution is final for the relayer (no daily retry loop); an operator can
    // re-request by hand with `request`. Preflight rejections and cancellations are re-evaluated.
    if (prior?.status === "rejected" && prior.onChain) {
      skipped.push({ ...base, reason: `rejected on-chain earlier: ${prior.detail ?? ""}` });
      continue;
    }

    const input = { payee, amountUnits, hcsTopicId, gradeSeq: sequenceNumber };
    if (opts.dryRun) {
      const check = await client.check(input, records);
      skipped.push({ ...base, reason: check.ok ? "dry run: would request" : `dry run: would reject (${formatRejections(check)})` });
      continue;
    }

    const res = await client.requestPayout(input, { records });
    if (res.status === "rejected") {
      // Only re-announce a rejection when it is new or its reason changed.
      if (prior?.status === "rejected" && prior.detail === res.reason) {
        skipped.push({ ...base, reason: `still rejected: ${res.reason}` });
        continue;
      }
      const retryable = res.preflight.rejections.every((r) => TRANSIENT.has(r.code));
      client.store.upsert(
        entry(grade, hcsTopicId, sequenceNumber, gradeId, payee, amountUnits, "rejected", { detail: res.reason, onChain: false }),
      );
      messages.push(message(grade, sequenceNumber, amountUnits, "rejected", undefined, `preflight: ${res.reason}${retryable ? " (will retry)" : ""}`));
      continue;
    }

    const warn = res.preflight.warnings.map((w) => w.code).join(", ");
    client.store.upsert(
      entry(grade, hcsTopicId, sequenceNumber, gradeId, payee, amountUnits, "requested", {
        txId: res.txId?.toString(),
        requestTxHash: res.hash,
        detail: warn ? `warnings: ${warn}` : undefined,
      }),
    );
    messages.push(message(grade, sequenceNumber, amountUnits, "requested", res.hash, requestedDetail(res.txId, warn)));
    // Refresh so a second grade in the same batch sees this request.
    records = await client.chain.listPayoutRecords();
  }
  await client.store.save();
  return { messages, skipped };
}

/**
 * Compares requests the relayer made with the Account's records and returns a PayoutMessage for
 * every request whose status changed (executed after approval, rejected by the vault, cancelled).
 */
export async function collectStatusUpdates(client: TreasuryClient): Promise<PayoutMessage[]> {
  const out: PayoutMessage[] = [];
  const [records, now] = await Promise.all([client.chain.listPayoutRecords(), client.chain.now()]);
  for (const prior of client.store.all()) {
    if (!prior.txId) continue;
    const record = records.find((r) => r.txId.toString() === prior.txId);
    if (!record) continue;
    let reason: string | undefined;
    const approveTx = client.store.approvalHash(record.txId);
    if (record.status === "FAILED") {
      reason = describeVaultRevert(await client.chain.executionResult(record.txId, approveTx as `0x${string}` | undefined));
    }
    const state = requestStateOf(record, now, reason);
    const status = payoutStatusOf(state);
    if (status === prior.status) continue;
    const evmTxHash = status === "cancelled" ? prior.cancelTxHash : approveTx ?? prior.requestTxHash;
    const detail = state.kind === "rejected" ? `on-chain: ${state.reason}` : `Account tx #${record.txId}`;
    client.store.upsert({ ...prior, status, approveTxHash: approveTx, detail, onChain: state.kind === "rejected" ? true : prior.onChain });
    out.push({
      type: "payout",
      chainId: prior.chainId,
      agentId: prior.agentId,
      gradeSeq: prior.gradeSeq,
      status,
      amountUnits: prior.amountUnits,
      ...(evmTxHash ? { evmTxHash } : {}),
      detail,
    });
  }
  await client.store.save();
  return out;
}

function requestedDetail(txId: bigint | undefined, warn: string): string {
  const id = txId !== undefined ? `Account tx #${txId}, ` : "";
  return `${id}held by timelock${warn ? `; warnings: ${warn}` : ""}`;
}

function entry(
  grade: GradeMessage,
  hcsTopicId: string,
  gradeSeq: number,
  gradeId: string,
  payee: Address,
  amountUnits: bigint,
  status: PayoutStatus,
  extra: Partial<StateEntry> = {},
): Omit<StateEntry, "updatedAt"> {
  return {
    gradeId,
    hcsTopicId,
    gradeSeq,
    chainId: grade.chainId,
    agentId: grade.agentId,
    payee,
    amountUnits: amountUnits.toString(),
    status,
    ...extra,
  };
}

function message(
  grade: GradeMessage,
  gradeSeq: number,
  amountUnits: bigint,
  status: PayoutStatus,
  evmTxHash: string | undefined,
  detail: string,
): PayoutMessage {
  return {
    type: "payout",
    chainId: grade.chainId,
    agentId: grade.agentId,
    gradeSeq,
    status,
    amountUnits: amountUnits.toString(),
    ...(evmTxHash ? { evmTxHash } : {}),
    detail,
  };
}
