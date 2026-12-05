/**
 * Dashboard contract for GET /api/treasury. Structurally identical copy of
 * packages/services/src/treasury-contract.ts (TreasuryStatus / TreasuryRequest), kept here so
 * @domino/treasury does not depend on @domino/services (which depends on us). Keep in sync.
 */
export interface TreasuryRequest {
  /** Bloxchain transaction/request id. */
  id: string;
  agentId?: string;
  payee: string;
  amountUnits: string;
  hcsTopicId: string;
  gradeSeq: number;
  /**
   * pending: in the timelock; ready: timelock elapsed, awaiting approval; completed: paid;
   * cancelled: cancelled by governance; rejected: execution reverted in the vault (reason = custom error).
   */
  status: "pending" | "ready" | "completed" | "cancelled" | "rejected";
  requestedAt: string;
  releaseAt?: string;
  requestTxHash?: string;
  executeTxHash?: string;
  /** PayoutVault custom error for rejections, e.g. "OverPayoutCap", "NotPayee", "AlreadyPaid". */
  reason?: string;
}

export interface TreasuryStatus {
  configured: true;
  /** True when served by the local simulation network (never real funds). */
  simulated?: boolean;
  network: "base-sepolia" | "sim";
  explorerBaseUrl: string;
  account: {
    address: string;
    timelockSec: number;
    roles: { role: string; holder: string }[];
    /** Function selectors the GuardController allows the Account to call on the vault. */
    allowlist: { target: string; selector: string; signature: string }[];
  };
  vault: {
    address: string;
    token: string;
    tokenSymbol: string;
    decimals: number;
    balanceUnits: string;
    perPayoutCapUnits: string;
    epochCapUnits: string;
    epochSpentUnits: string;
    epochEndsAt: string;
    payees: { address: string; agentId?: string }[];
  };
  requests: TreasuryRequest[];
}

export type TreasuryStatusResponse = TreasuryStatus | { configured: false };
