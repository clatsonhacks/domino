import type { Address, Hex } from "viem";
import type { PayoutCall } from "./vault.js";

/** On-chain vault state used for preflight checks. Amounts in token base units. */
export interface VaultSnapshot {
  address: Address;
  token: Address;
  tokenSymbol: string;
  tokenDecimals: number;
  owner: Address;
  balance: bigint;
  perPayoutCap: bigint;
  epochCap: bigint;
  epochLength: bigint;
  /** Vault deployment timestamp; epoch n spans [genesis + n*epochLength, genesis + (n+1)*epochLength). */
  genesis: bigint;
  currentEpoch: bigint;
  paidInCurrentEpoch: bigint;
  /** Registration status of every payee we were asked about. */
  payees: Record<Address, boolean>;
}

/** Governance facts about the Account, for dashboards and audits. */
export interface AccountInfo {
  address: Address;
  timelockSec: number;
  roles: { role: string; holder: Address }[];
  /** Vault functions the GuardController lets the Account call, with their whitelisted target. */
  allowlist: { target: Address; selector: Hex; signature: string }[];
}

/** Mirrors EngineBlox.TxStatus. */
export type BloxTxStatus = "UNDEFINED" | "PENDING" | "EXECUTING" | "PROCESSING_PAYMENT" | "CANCELLED" | "COMPLETED" | "FAILED";

/** A payout request as recorded by the governed Account (one EngineBlox TxRecord targeting PayoutVault.payout). */
export interface PayoutRecord {
  txId: bigint;
  status: BloxTxStatus;
  releaseTime: bigint;
  requester: Address;
  target: Address;
  call: PayoutCall;
  gradeId: Hex;
  /** keccak256 of the execution returndata (zero while pending / on empty result). */
  resultHash: Hex;
}

export type RequestState =
  | { kind: "pending"; releaseTime: bigint; ready: boolean }
  | { kind: "completed" }
  | { kind: "cancelled" }
  | { kind: "rejected"; reason: string; onChain: boolean }
  | { kind: "executing" };

export interface PayoutRequestView {
  txId: bigint;
  call: PayoutCall;
  gradeId: Hex;
  requester: Address;
  state: RequestState;
  requestTxHash?: Hex;
  approveTxHash?: Hex;
  cancelTxHash?: Hex;
}

export interface SentTx {
  hash: Hex;
}

export interface ApproveOutcome extends SentTx {
  txId: bigint;
  status: BloxTxStatus;
  /** Decoded vault revert when the inner call failed (FAILED record). */
  reason?: string;
}

/**
 * Everything the treasury needs from the chain. The production implementation (ChainAdapter)
 * talks to the Bloxchain Account through @bloxchain/sdk; tests use an in-memory fake.
 */
export interface TreasuryChain {
  readonly account: Address;
  readonly vault: Address;
  /** Latest block timestamp (what `block.timestamp` will be compared against). */
  now(): Promise<bigint>;
  readVault(payees: readonly Address[]): Promise<VaultSnapshot>;
  describeAccount(): Promise<AccountInfo>;
  isPaid(gradeId: Hex): Promise<boolean>;
  /** Every Account TxRecord whose target is the vault and selector is `payout`. */
  listPayoutRecords(): Promise<PayoutRecord[]>;
  /** Settler: `executeWithTimeLock(vault, 0, payout, params, gas, DOMINO_PAYOUT)`. */
  requestPayout(call: PayoutCall, opts?: { skipSimulation?: boolean; from?: "settler" | "approver" }): Promise<SentTx & { txId?: bigint }>;
  /** Approver: `approveTimeLockExecution(txId)`; reads the inner outcome from the receipt. */
  approve(txId: bigint, opts?: { skipSimulation?: boolean }): Promise<ApproveOutcome>;
  /** Approver (or settler): `cancelTimeLockExecution(txId)`. */
  cancel(txId: bigint, opts?: { as?: "approver" | "settler" }): Promise<SentTx>;
  /** Returndata of a terminal record, when it can be found. `hint` is the approval tx hash, if known. */
  executionResult(txId: bigint, hint?: Hex): Promise<Hex | undefined>;
}
