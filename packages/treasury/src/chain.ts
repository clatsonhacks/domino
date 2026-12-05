import {
  ENGINE_BLOX_EVENTS_ABI,
  GuardController,
  readInnerOutcomes,
  txIdFromReceipt,
  ALL_ERROR_ABI,
  decodeRevert,
  type TxRecord,
} from "@bloxchain/sdk";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  parseEventLogs,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { requireAddress, type TreasuryEnv } from "./config.js";
import {
  BROADCASTER_ROLE,
  GOVERNED_FUNCTIONS,
  OWNER_ROLE,
  PAYOUT_APPROVER_ROLE,
  PAYOUT_APPROVER_ROLE_NAME,
  PAYOUT_REQUESTER_ROLE,
  PAYOUT_REQUESTER_ROLE_NAME,
  RECOVERY_ROLE,
} from "./governance.js";
import { bloxStatusName } from "./preflight.js";
import type { AccountInfo, ApproveOutcome, PayoutRecord, SentTx, TreasuryChain, VaultSnapshot } from "./types.js";
import {
  PAYOUT_OPERATION_TYPE,
  PAYOUT_SELECTOR,
  decodePayoutParams,
  describeVaultRevert,
  encodePayoutParams,
  erc20Abi,
  gradeIdOf,
  payoutVaultAbi,
  type PayoutCall,
} from "./vault.js";

const HISTORY_PAGE = 100n;
const LOG_CHUNK = 9_000n;
/** Gas for writes sent without simulation (demo of on-chain rejections): estimation would refuse them. */
const UNSIMULATED_GAS = 600_000n;

export interface Clients {
  chain: Chain;
  publicClient: PublicClient;
  settler: WalletClient;
  approver: WalletClient;
  owner?: WalletClient;
}

export function makeClients(env: TreasuryEnv): Clients {
  const chain = baseSepolia;
  const transport = http(env.BASE_SEPOLIA_RPC_URL);
  const publicClient = createPublicClient({ chain, transport }) as PublicClient;
  const wallet = (key: Hex) => createWalletClient({ chain, transport, account: privateKeyToAccount(key) });
  return {
    chain,
    publicClient,
    settler: wallet(env.SETTLER_PRIVATE_KEY),
    approver: wallet(env.APPROVER_PRIVATE_KEY),
    owner: env.OWNER_PRIVATE_KEY ? wallet(env.OWNER_PRIVATE_KEY) : undefined,
  };
}

export const addressOf = (w: WalletClient): Address => {
  if (!w.account) throw new Error("wallet client has no account");
  return w.account.address;
};

/**
 * The production TreasuryChain: the Bloxchain governed Account (via @bloxchain/sdk GuardController)
 * and PayoutVault (via viem) on Base Sepolia.
 */
export class ChainAdapter implements TreasuryChain {
  readonly account: Address;
  readonly vault: Address;
  private readonly settlerGc: GuardController;
  private readonly approverGc: GuardController;
  /** Read-only wrapper; role-gated views are read as the settler (which holds roles). */
  private readonly reader: GuardController;
  private readonly settlerAddress: Address;
  private readonly approverAddress: Address;

  constructor(
    private readonly clients: Clients,
    private readonly env: TreasuryEnv,
  ) {
    this.account = requireAddress(env.BLOX_ACCOUNT_ADDRESS, "BLOX_ACCOUNT_ADDRESS");
    this.vault = requireAddress(env.PAYOUT_VAULT_ADDRESS, "PAYOUT_VAULT_ADDRESS");
    this.settlerAddress = addressOf(clients.settler);
    this.approverAddress = addressOf(clients.approver);
    const { publicClient, chain } = clients;
    this.settlerGc = new GuardController(publicClient, clients.settler, this.account, chain);
    this.approverGc = new GuardController(publicClient, clients.approver, this.account, chain);
    this.reader = new GuardController(publicClient, undefined, this.account, chain, this.settlerAddress);
  }

  private get pc(): PublicClient {
    return this.clients.publicClient;
  }

  async now(): Promise<bigint> {
    return (await this.pc.getBlock({ blockTag: "latest" })).timestamp;
  }

  async readVault(payees: readonly Address[]): Promise<VaultSnapshot> {
    const read = <T>(functionName: string, args: readonly unknown[] = []) =>
      this.pc.readContract({ address: this.vault, abi: payoutVaultAbi, functionName: functionName as never, args: args as never }) as Promise<T>;
    const [token, owner, perPayoutCap, epochCap, epochLength, genesis, currentEpoch] = await Promise.all([
      read<Address>("token"),
      read<Address>("owner"),
      read<bigint>("perPayoutCap"),
      read<bigint>("epochCap"),
      read<bigint>("epochLength"),
      read<bigint>("genesis"),
      read<bigint>("currentEpoch"),
    ]);
    const meta = [
      { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
      { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
    ] as const;
    const [balance, paidInCurrentEpoch, tokenSymbol, tokenDecimals, flags] = await Promise.all([
      this.pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [this.vault] }),
      read<bigint>("paidInEpoch", [currentEpoch]),
      this.pc.readContract({ address: token, abi: meta, functionName: "symbol" }).catch(() => "?"),
      this.pc.readContract({ address: token, abi: meta, functionName: "decimals" }).catch(() => 6),
      Promise.all(payees.map((p) => read<boolean>("isPayee", [p]))),
    ]);
    const map: Record<Address, boolean> = {};
    payees.forEach((p, i) => (map[getAddress(p)] = flags[i] ?? false));
    return {
      address: this.vault,
      token,
      tokenSymbol,
      tokenDecimals: Number(tokenDecimals),
      owner,
      balance,
      perPayoutCap,
      epochCap,
      epochLength: BigInt(epochLength),
      genesis: BigInt(genesis),
      currentEpoch,
      paidInCurrentEpoch,
      payees: map,
    };
  }

  async describeAccount(): Promise<AccountInfo> {
    const r = this.reader;
    const wallets = (role: Hex) => r.getAuthorizedWallets(role).catch(() => [] as Address[]);
    const [timelock, owners, broadcasters, recovery, requesters, approvers] = await Promise.all([
      r.getTimeLockPeriodSec(),
      wallets(OWNER_ROLE),
      wallets(BROADCASTER_ROLE),
      wallets(RECOVERY_ROLE),
      wallets(PAYOUT_REQUESTER_ROLE),
      wallets(PAYOUT_APPROVER_ROLE),
    ]);
    const roles: AccountInfo["roles"] = [
      ...owners.map((holder) => ({ role: "OWNER", holder })),
      ...recovery.map((holder) => ({ role: "RECOVERY", holder })),
      ...broadcasters.map((holder) => ({ role: "BROADCASTER", holder })),
      ...requesters.map((holder) => ({ role: PAYOUT_REQUESTER_ROLE_NAME, holder })),
      ...approvers.map((holder) => ({ role: PAYOUT_APPROVER_ROLE_NAME, holder })),
    ];
    const allowlist: AccountInfo["allowlist"] = [];
    for (const fn of GOVERNED_FUNCTIONS) {
      const targets = await r.getFunctionWhitelistTargets(fn.selector).catch(() => [] as Address[]);
      for (const target of targets) allowlist.push({ target, selector: fn.selector, signature: fn.signature });
    }
    return { address: this.account, timelockSec: Number(timelock), roles, allowlist };
  }

  async isPaid(gradeId: Hex): Promise<boolean> {
    return this.pc.readContract({ address: this.vault, abi: payoutVaultAbi, functionName: "paid", args: [gradeId] });
  }

  async listPayoutRecords(): Promise<PayoutRecord[]> {
    const out: PayoutRecord[] = [];
    for (let from = 1n; ; from += HISTORY_PAGE) {
      const page = await this.reader.getTransactionHistory(from, from + HISTORY_PAGE - 1n);
      for (const rec of page) {
        const record = toPayoutRecord(rec, this.vault);
        if (record) out.push(record);
      }
      if (BigInt(page.length) < HISTORY_PAGE) break;
    }
    return out;
  }

  async requestPayout(
    call: PayoutCall,
    opts: { skipSimulation?: boolean; from?: "settler" | "approver" } = {},
  ): Promise<SentTx & { txId?: bigint }> {
    const useApprover = opts.from === "approver";
    const gc = useApprover ? this.approverGc : this.settlerGc;
    const from = useApprover ? this.approverAddress : this.settlerAddress;
    const res = await gc.executeWithTimeLock(
      this.vault,
      0n,
      PAYOUT_SELECTOR,
      encodePayoutParams(call),
      this.env.PAYOUT_INNER_GAS,
      PAYOUT_OPERATION_TYPE,
      opts.skipSimulation ? { from, simulationMode: "skip", gas: UNSIMULATED_GAS } : { from },
    );
    const receipt = await res.wait();
    if (receipt.status !== "success") {
      throw new OnChainRevertError("executeWithTimeLock", res.hash, await this.revertReason(receipt));
    }
    return { hash: res.hash, txId: txIdFromReceipt(receipt, { address: this.account }) };
  }

  async approve(txId: bigint, opts: { skipSimulation?: boolean } = {}): Promise<ApproveOutcome> {
    const res = await this.approverGc.approveTimeLockExecution(txId, {
      from: this.approverAddress,
      // Explicit gas: the inner vault call's failure is swallowed into a FAILED record, so an
      // eth_estimateGas answer can be too low for the inner call and still "succeed".
      gas: this.env.APPROVE_GAS,
      ...(opts.skipSimulation ? { simulationMode: "skip" as const } : {}),
    });
    const receipt = await res.wait();
    if (receipt.status !== "success") {
      return { hash: res.hash, txId, status: "PENDING", reason: `approval reverted: ${await this.revertReason(receipt)}` };
    }
    const outcome = readInnerOutcomes(receipt, { address: this.account, abi: payoutVaultAbi as unknown as readonly unknown[] }).find(
      (o) => o.txId === txId,
    );
    if (!outcome) return { hash: res.hash, txId, status: "UNDEFINED", reason: "no terminal TransactionEvent in receipt" };
    const status = bloxStatusName(outcome.status);
    return {
      hash: res.hash,
      txId,
      status,
      ...(status === "FAILED" ? { reason: describeVaultRevert(outcome.result as Hex | undefined) } : {}),
    };
  }

  async cancel(txId: bigint, opts: { as?: "approver" | "settler" } = {}): Promise<SentTx> {
    const asSettler = opts.as === "settler";
    const gc = asSettler ? this.settlerGc : this.approverGc;
    const res = await gc.cancelTimeLockExecution(txId, { from: asSettler ? this.settlerAddress : this.approverAddress });
    const receipt = await res.wait();
    if (receipt.status !== "success") {
      throw new OnChainRevertError("cancelTimeLockExecution", res.hash, await this.revertReason(receipt));
    }
    return { hash: res.hash };
  }

  async executionResult(txId: bigint, hint?: Hex): Promise<Hex | undefined> {
    if (hint) {
      const receipt = await this.pc.getTransactionReceipt({ hash: hint }).catch(() => undefined);
      const found = receipt ? findResult(receipt.logs, this.account, txId) : undefined;
      if (found !== undefined) return found;
    }
    const latest = await this.pc.getBlockNumber();
    const start = this.env.TREASURY_START_BLOCK ?? (latest > LOG_CHUNK ? latest - LOG_CHUNK : 0n);
    for (let to = latest; to >= start; to -= LOG_CHUNK) {
      const from = to - LOG_CHUNK + 1n > start ? to - LOG_CHUNK + 1n : start;
      const logs = await this.pc
        .getLogs({
          address: this.account,
          event: ENGINE_BLOX_EVENTS_ABI[1],
          args: { txId },
          fromBlock: from,
          toBlock: to,
        })
        .catch(() => []);
      const log = logs[0];
      if (log) return (log as unknown as { args: { result: Hex } }).args.result;
      if (from === start) break;
    }
    return undefined;
  }

  /** Re-runs a reverted transaction as an eth_call at its block to recover the revert reason. */
  async revertReason(receipt: TransactionReceipt): Promise<string> {
    try {
      const tx = await this.pc.getTransaction({ hash: receipt.transactionHash });
      await this.pc.call({ account: tx.from, to: tx.to ?? undefined, data: tx.input, gas: tx.gas, blockNumber: receipt.blockNumber });
      return "reverted (no reason on replay)";
    } catch (e) {
      const data = extractData(e);
      if (data) {
        const decoded = decodeRevert(data, [...(ALL_ERROR_ABI as readonly unknown[]), ...payoutVaultAbi]);
        if (decoded) return decoded.message ?? decoded.errorName;
        return data;
      }
      return (e as { shortMessage?: string }).shortMessage ?? String(e);
    }
  }
}

export class OnChainRevertError extends Error {
  constructor(
    readonly method: string,
    readonly hash: Hex,
    readonly reason: string,
  ) {
    super(`${method} reverted on-chain (${hash}): ${reason}`);
    this.name = "OnChainRevertError";
  }
}

export function toPayoutRecord(rec: TxRecord, vault: Address): PayoutRecord | undefined {
  if (rec.params.target.toLowerCase() !== vault.toLowerCase()) return undefined;
  if (rec.params.executionSelector.toLowerCase() !== PAYOUT_SELECTOR.toLowerCase()) return undefined;
  let call: PayoutCall;
  try {
    call = decodePayoutParams(rec.params.executionParams);
  } catch {
    return undefined;
  }
  return {
    txId: BigInt(rec.txId),
    status: bloxStatusName(rec.status),
    releaseTime: BigInt(rec.releaseTime),
    requester: getAddress(rec.params.requester),
    target: getAddress(rec.params.target),
    call,
    gradeId: gradeIdOf(call.hcsTopicId, call.gradeSeq),
    resultHash: rec.resultHash,
  };
}

function findResult(logs: readonly { address: Address; data: Hex; topics: readonly Hex[] }[], account: Address, txId: bigint) {
  const parsed = parseEventLogs({
    abi: ENGINE_BLOX_EVENTS_ABI,
    logs: logs.filter((l) => l.address.toLowerCase() === account.toLowerCase()) as never,
    eventName: "TxExecutionResult",
  });
  const hit = parsed.find((p) => (p.args as { txId: bigint }).txId === txId);
  return hit ? (hit.args as { result: Hex }).result : undefined;
}

function extractData(e: unknown): Hex | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 8 && cur && typeof cur === "object"; i++) {
    const data = (cur as { data?: unknown }).data;
    if (typeof data === "string" && data.startsWith("0x")) return data as Hex;
    if (data && typeof data === "object" && typeof (data as { data?: unknown }).data === "string") {
      return (data as { data: Hex }).data;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}
