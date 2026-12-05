import { getAddress, type Address, type Hex } from "viem";
import { formatRejections, preflight, requestStateOf, type PreflightResult } from "./preflight.js";
import type { TreasuryStateStore } from "./state.js";
import type { ApproveOutcome, PayoutRecord, PayoutRequestView, SentTx, TreasuryChain, VaultSnapshot } from "./types.js";
import { describeVaultRevert, gradeIdOf, vaultRevertName, type PayoutCall } from "./vault.js";
import { collectStatusUpdates, relayGrades } from "./relayer.js";
import type { GradeMessage, PayoutMessage } from "@domino/hedera";
import type { TreasuryRequest, TreasuryStatus } from "./status-contract.js";
import { BASE_SEPOLIA_EXPLORER } from "./config.js";

export interface RequestPayoutInput {
  payee: Address;
  amountUnits: bigint;
  hcsTopicId: string;
  gradeSeq: bigint | number;
}

export type RequestPayoutResult =
  | { status: "requested"; gradeId: Hex; hash: Hex; txId?: bigint; preflight: PreflightResult }
  | { status: "rejected"; gradeId: Hex; preflight: PreflightResult; reason: string };

export interface VaultState extends VaultSnapshot {
  pendingRequests: number;
  pendingUnits: bigint;
}

export interface ApproveReadyOptions {
  /**
   * When true, a ready request that preflight says the vault would reject is cancelled instead of
   * approved (saves the approval gas). Default false: approve it and let the vault reject it
   * on-chain, which leaves a FAILED record with the revert reason as the audit trail.
   */
  cancelDoomed?: boolean;
}

export type ApproveReadyItem =
  | (ApproveOutcome & { action: "approved"; call: PayoutCall })
  | (SentTx & { action: "cancelled"; txId: bigint; call: PayoutCall; reason: string })
  | { action: "error"; txId: bigint; call: PayoutCall; error: string };

/**
 * Operates the governed treasury: payout requests go through the Bloxchain Account's
 * time-delayed path only (request -> timelock -> approve), and nothing here holds a key that
 * could skip it. Agents are never signers; they only appear as payees.
 */
export class TreasuryClient {
  private readonly knownPayees: Address[];

  constructor(
    readonly chain: TreasuryChain,
    readonly store: TreasuryStateStore,
    opts: { knownPayees?: readonly Address[] } = {},
  ) {
    this.knownPayees = [...new Set((opts.knownPayees ?? []).map((a) => getAddress(a)))];
  }

  private payeeCandidates(extra: readonly Address[] = []): Address[] {
    const fromState = this.store.all().map((e) => e.payee as Address);
    return [...new Set([...this.knownPayees, ...fromState, ...extra].map((a) => getAddress(a)))];
  }

  async vaultState(extraPayees: readonly Address[] = []): Promise<VaultState> {
    const [snapshot, records] = await Promise.all([
      this.chain.readVault(this.payeeCandidates(extraPayees)),
      this.chain.listPayoutRecords(),
    ]);
    const pending = records.filter((r) => r.status === "PENDING");
    return {
      ...snapshot,
      pendingRequests: pending.length,
      pendingUnits: pending.reduce((s, r) => s + r.call.amountUnits, 0n),
    };
  }

  /** Mirrors the vault's rules against live state. Reads only. */
  async check(input: RequestPayoutInput, records?: readonly PayoutRecord[]): Promise<PreflightResult> {
    const call = toCall(input);
    const gradeId = gradeIdOf(call.hcsTopicId, call.gradeSeq);
    const [vault, paid, all] = await Promise.all([
      this.chain.readVault(this.payeeCandidates([call.payee])),
      this.chain.isPaid(gradeId),
      records ? Promise.resolve(records) : this.chain.listPayoutRecords(),
    ]);
    const pendingUnits = all.filter((r) => r.status === "PENDING").reduce((s, r) => s + r.call.amountUnits, 0n);
    return preflight(call, { vault, paid, existing: all.filter((r) => r.gradeId === gradeId), pendingUnits });
  }

  /**
   * Request a payout on the delayed path. Preflight rejections spend no gas. `force` skips the
   * preflight gate (still reported) so an on-chain rejection can be demonstrated: the request is
   * accepted by the Account and the vault reverts it at approval, leaving a FAILED record.
   */
  async requestPayout(
    input: RequestPayoutInput,
    opts: { force?: boolean; records?: readonly PayoutRecord[] } = {},
  ): Promise<RequestPayoutResult> {
    const call = toCall(input);
    const gradeId = gradeIdOf(call.hcsTopicId, call.gradeSeq);
    const result = await this.check(input, opts.records);
    if (!result.ok && !opts.force) {
      return { status: "rejected", gradeId, preflight: result, reason: formatRejections(result) };
    }
    const sent = await this.chain.requestPayout(call);
    return { status: "requested", gradeId, hash: sent.hash, txId: sent.txId, preflight: result };
  }

  /** Approve every pending payout whose timelock has elapsed (approver key). */
  async approveReady(opts: ApproveReadyOptions = {}): Promise<ApproveReadyItem[]> {
    const [records, now] = await Promise.all([this.chain.listPayoutRecords(), this.chain.now()]);
    const ready = records.filter((r) => r.status === "PENDING" && now >= r.releaseTime);
    const out: ApproveReadyItem[] = [];
    for (const record of ready) {
      try {
        if (opts.cancelDoomed) {
          const others = records.filter((r) => r.txId !== record.txId);
          const check = await this.check(record.call, others);
          if (!check.ok) {
            const sent = await this.chain.cancel(record.txId, { as: "approver" });
            out.push({ action: "cancelled", txId: record.txId, call: record.call, hash: sent.hash, reason: formatRejections(check) });
            continue;
          }
        }
        const outcome = await this.chain.approve(record.txId);
        this.store.recordApproval(record.txId, outcome.hash);
        out.push({ ...outcome, action: "approved", call: record.call });
      } catch (e) {
        out.push({ action: "error", txId: record.txId, call: record.call, error: errorText(e) });
      }
    }
    await this.store.save();
    return out;
  }

  async cancel(txId: bigint, as: "approver" | "settler" = "approver"): Promise<SentTx> {
    const sent = await this.chain.cancel(txId, { as });
    const entry = this.store.byTxId(txId);
    if (entry) this.store.upsert({ ...entry, status: "cancelled", cancelTxHash: sent.hash });
    await this.store.save();
    return sent;
  }

  /** Every payout request the Account knows about, with timelock and outcome. */
  async listRequests(): Promise<PayoutRequestView[]> {
    const [records, now] = await Promise.all([this.chain.listPayoutRecords(), this.chain.now()]);
    const views: PayoutRequestView[] = [];
    for (const record of records) {
      let reason: string | undefined;
      if (record.status === "FAILED") {
        const hint = this.store.approvalHash(record.txId) as Hex | undefined;
        reason = describeVaultRevert(await this.chain.executionResult(record.txId, hint));
      }
      const entry = this.store.get(record.gradeId);
      views.push({
        txId: record.txId,
        call: record.call,
        gradeId: record.gradeId,
        requester: record.requester,
        state: requestStateOf(record, now, reason),
        requestTxHash: entry?.txId === record.txId.toString() ? (entry.requestTxHash as Hex | undefined) : undefined,
        approveTxHash: this.store.approvalHash(record.txId) as Hex | undefined,
        cancelTxHash: entry?.txId === record.txId.toString() ? (entry.cancelTxHash as Hex | undefined) : undefined,
      });
    }
    return views.sort((a, b) => (a.txId < b.txId ? -1 : 1));
  }

  /**
   * Dashboard snapshot (GET /api/treasury). Request states map to pending / ready / completed /
   * cancelled / rejected; a rejection carries the PayoutVault custom error name as `reason`.
   */
  async status(): Promise<TreasuryStatus> {
    const [account, vault, records, now] = await Promise.all([
      this.chain.describeAccount(),
      this.chain.readVault(this.payeeCandidates()),
      this.chain.listPayoutRecords(),
      this.chain.now(),
    ]);
    const agentOf = new Map(this.store.all().map((e) => [getAddress(e.payee), e.agentId] as const));
    const iso = (sec: bigint) => new Date(Number(sec) * 1000).toISOString();
    const requests: TreasuryRequest[] = [];
    for (const r of records) {
      const entry = this.store.get(r.gradeId);
      const sameTx = entry?.txId === r.txId.toString();
      const executeTxHash = this.store.approvalHash(r.txId);
      let status: TreasuryRequest["status"];
      let reason: string | undefined;
      switch (r.status) {
        case "PENDING":
          status = now >= r.releaseTime ? "ready" : "pending";
          break;
        case "COMPLETED":
          status = "completed";
          break;
        case "CANCELLED":
          status = "cancelled";
          break;
        case "FAILED":
          status = "rejected";
          reason = vaultRevertName(await this.chain.executionResult(r.txId, executeTxHash as Hex | undefined)) ?? "UnknownRevert";
          break;
        default:
          status = "pending"; // EXECUTING / PROCESSING_PAYMENT are transient within one transaction
      }
      requests.push({
        id: r.txId.toString(),
        ...(entry?.agentId ?? agentOf.get(r.call.payee) ? { agentId: entry?.agentId ?? agentOf.get(r.call.payee) } : {}),
        payee: r.call.payee,
        amountUnits: r.call.amountUnits.toString(),
        hcsTopicId: r.call.hcsTopicId,
        gradeSeq: Number(r.call.gradeSeq),
        status,
        requestedAt: iso(r.releaseTime - BigInt(account.timelockSec)),
        releaseAt: iso(r.releaseTime),
        ...(sameTx && entry?.requestTxHash ? { requestTxHash: entry.requestTxHash } : {}),
        ...(executeTxHash ? { executeTxHash } : {}),
        ...(reason ? { reason } : {}),
      });
    }
    return {
      configured: true,
      network: "base-sepolia",
      explorerBaseUrl: BASE_SEPOLIA_EXPLORER,
      account: {
        address: account.address,
        timelockSec: account.timelockSec,
        roles: account.roles.map((r) => ({ role: r.role, holder: r.holder })),
        allowlist: account.allowlist.map((a) => ({ target: a.target, selector: a.selector, signature: a.signature })),
      },
      vault: {
        address: vault.address,
        token: vault.token,
        tokenSymbol: vault.tokenSymbol,
        decimals: vault.tokenDecimals,
        balanceUnits: vault.balance.toString(),
        perPayoutCapUnits: vault.perPayoutCap.toString(),
        epochCapUnits: vault.epochCap.toString(),
        epochSpentUnits: vault.paidInCurrentEpoch.toString(),
        epochEndsAt: iso(vault.genesis + (vault.currentEpoch + 1n) * vault.epochLength),
        payees: Object.entries(vault.payees)
          .filter(([, ok]) => ok)
          .map(([address]) => {
            const agentId = agentOf.get(getAddress(address));
            return agentId ? { address, agentId } : { address };
          }),
      },
      requests: requests.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id))),
    };
  }

  /**
   * services' PayoutRelay: request payouts for new grades (idempotent), then report status changes
   * of earlier requests (executed / rejected on-chain / cancelled). Returns HCS PayoutMessages.
   */
  async relay(grades: { topicId: string; seq: number; grade: GradeMessage; payee: string }[]): Promise<PayoutMessage[]> {
    const payees = new Map(grades.map((g) => [g.grade.agentId, g.payee]));
    const fresh = await relayGrades(
      this,
      grades.map((g) => ({ grade: g.grade, hcsTopicId: g.topicId, sequenceNumber: g.seq })),
      { payeeOf: (agentId) => payees.get(agentId) },
    );
    const updates = await collectStatusUpdates(this);
    return [...fresh.messages, ...updates];
  }
}

export function toCall(input: RequestPayoutInput): PayoutCall {
  return {
    payee: getAddress(input.payee),
    amountUnits: BigInt(input.amountUnits),
    hcsTopicId: input.hcsTopicId,
    gradeSeq: BigInt(input.gradeSeq),
  };
}

export function errorText(e: unknown): string {
  if (e && typeof e === "object") {
    const any = e as { shortMessage?: string; message?: string };
    return any.shortMessage ?? any.message ?? String(e);
  }
  return String(e);
}
