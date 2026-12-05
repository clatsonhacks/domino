import { describe, expect, it } from "vitest";
import { encodeErrorResult, getAddress, keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import { GuardConfigActionType, RoleConfigActionType, TxAction, CORE_ROLE_HASHES } from "@bloxchain/sdk";
import type { GradeMessage } from "@domino/hedera";
import {
  GOVERNED_FUNCTIONS,
  MemoryStateStore,
  OWNER_ROLE,
  PAYOUT_APPROVER_ROLE,
  PAYOUT_REQUESTER_ROLE,
  PAYOUT_SELECTOR,
  TreasuryClient,
  bitmap,
  collectStatusUpdates,
  decodePayoutParams,
  describeVaultRevert,
  encodePayoutParams,
  gradeIdOf,
  guardConfigPlan,
  loadTreasuryEnv,
  payoutCalldata,
  payoutStatusOf,
  payoutVaultAbi,
  preflight,
  relayGrades,
  requestStateOf,
  roleConfigPlan,
  roleGrants,
  toPayoutRecord,
  vaultRevertName,
  type AccountInfo,
  type ApproveOutcome,
  type PayoutCall,
  type PayoutRecord,
  type TreasuryChain,
  type VaultSnapshot,
} from "../src/index.js";

const AGENT_A = getAddress("0x00000000000000000000000000000000000000a1");
const AGENT_B = getAddress("0x00000000000000000000000000000000000000b2");
const STRANGER = getAddress("0x00000000000000000000000000000000000000c3");
const ACCOUNT = getAddress("0x0000000000000000000000000000000000000acc");
const VAULT = getAddress("0x000000000000000000000000000000000000f00d");
const SETTLER = getAddress("0x00000000000000000000000000000000000005e7");
const TIMELOCK = 86_400n;
const TOPIC = "0.0.5005";

/** In-memory Bloxchain Account + PayoutVault with the same rules as the contracts. */
class FakeChain implements TreasuryChain {
  readonly account = ACCOUNT;
  readonly vault = VAULT;
  time = 1_000_000n;
  balance = 1_000_000_000n;
  perPayoutCap = 50_000_000n;
  epochCap = 120_000_000n;
  epochLength = 86_400n;
  genesis = 1_000_000n;
  payees = new Set<string>([AGENT_A, AGENT_B]);
  paid = new Set<string>();
  paidInEpoch = new Map<bigint, bigint>();
  records: (PayoutRecord & { result?: Hex })[] = [];
  sent = 0;
  private hashN = 0;

  private hash(): Hex {
    return toHex(++this.hashN, { size: 32 });
  }
  private epoch() {
    return (this.time - this.genesis) / this.epochLength;
  }
  async now() {
    return this.time;
  }
  async readVault(payees: readonly Address[]): Promise<VaultSnapshot> {
    const map: Record<Address, boolean> = {};
    for (const p of payees) map[getAddress(p)] = this.payees.has(getAddress(p));
    return {
      address: VAULT,
      token: getAddress("0x036CbD53842c5426634e7929541eC2318f3dCF7e"),
      tokenSymbol: "USDC",
      tokenDecimals: 6,
      owner: ACCOUNT,
      balance: this.balance,
      perPayoutCap: this.perPayoutCap,
      epochCap: this.epochCap,
      epochLength: this.epochLength,
      genesis: this.genesis,
      currentEpoch: this.epoch(),
      paidInCurrentEpoch: this.paidInEpoch.get(this.epoch()) ?? 0n,
      payees: map,
    };
  }
  async describeAccount(): Promise<AccountInfo> {
    return {
      address: ACCOUNT,
      timelockSec: Number(TIMELOCK),
      roles: [{ role: "DOMINO_PAYOUT_REQUESTER", holder: SETTLER }],
      allowlist: [{ target: VAULT, selector: PAYOUT_SELECTOR, signature: "payout(address,uint256,string,uint64)" }],
    };
  }
  async isPaid(gradeId: Hex) {
    return this.paid.has(gradeId);
  }
  async listPayoutRecords() {
    return this.records.map((r) => ({ ...r, call: { ...r.call } }));
  }
  async requestPayout(call: PayoutCall) {
    this.sent++;
    const txId = BigInt(this.records.length + 1);
    this.records.push({
      txId,
      status: "PENDING",
      releaseTime: this.time + TIMELOCK,
      requester: SETTLER,
      target: VAULT,
      call,
      gradeId: gradeIdOf(call.hcsTopicId, call.gradeSeq),
      resultHash: `0x${"0".repeat(64)}`,
    });
    return { hash: this.hash(), txId };
  }
  async approve(txId: bigint): Promise<ApproveOutcome> {
    this.sent++;
    const r = this.records.find((x) => x.txId === txId)!;
    if (r.status !== "PENDING") return { hash: this.hash(), txId, status: r.status, reason: "approval reverted: status" };
    if (this.time < r.releaseTime) return { hash: this.hash(), txId, status: "PENDING", reason: "approval reverted: BeforeReleaseTime" };
    const err = this.vaultError(r.call);
    if (err) {
      r.status = "FAILED";
      r.result = err;
      return { hash: this.hash(), txId, status: "FAILED", reason: describeVaultRevert(err) };
    }
    r.status = "COMPLETED";
    this.paid.add(r.gradeId);
    this.paidInEpoch.set(this.epoch(), (this.paidInEpoch.get(this.epoch()) ?? 0n) + r.call.amountUnits);
    this.balance -= r.call.amountUnits;
    return { hash: this.hash(), txId, status: "COMPLETED" };
  }
  private vaultError(c: PayoutCall): Hex | undefined {
    const e = (errorName: string, args?: readonly unknown[]) =>
      encodeErrorResult({ abi: payoutVaultAbi, errorName: errorName as never, args: args as never });
    if (c.amountUnits === 0n) return e("ZeroAmount");
    if (!this.payees.has(getAddress(c.payee))) return e("NotPayee", [c.payee]);
    if (c.amountUnits > this.perPayoutCap) return e("OverPayoutCap", [c.amountUnits, this.perPayoutCap]);
    const id = gradeIdOf(c.hcsTopicId, c.gradeSeq);
    if (this.paid.has(id)) return e("AlreadyPaid", [id]);
    const wouldBe = (this.paidInEpoch.get(this.epoch()) ?? 0n) + c.amountUnits;
    if (wouldBe > this.epochCap) return e("OverEpochCap", [wouldBe, this.epochCap]);
    if (c.amountUnits > this.balance) return e("TransferFailed");
    return undefined;
  }
  async cancel(txId: bigint) {
    this.sent++;
    const r = this.records.find((x) => x.txId === txId)!;
    if (r.status !== "PENDING") throw new Error("TransactionStatusMismatch");
    r.status = "CANCELLED";
    return { hash: this.hash() };
  }
  async executionResult(txId: bigint) {
    return this.records.find((x) => x.txId === txId)?.result;
  }
}

const setup = () => {
  const chain = new FakeChain();
  const store = new MemoryStateStore();
  return { chain, store, client: new TreasuryClient(chain, store, { knownPayees: [AGENT_A, AGENT_B] }) };
};

const grade = (agentId: string, rewardUnits: string, chainId = "fomc-2026-12"): GradeMessage => ({
  type: "grade",
  chainId,
  agentId,
  total: -1.2,
  links: [],
  rewardUnits,
});

describe("vault encoding", () => {
  it("gradeId matches PayoutVault.gradeId (pinned by forge test)", () => {
    expect(gradeIdOf("0.0.5005", 7)).toBe("0xc4aad473fc3f35e8d1448516101829dd370ba1b5924d1026ed6727e4b0920f80");
  });

  it("payout params round-trip and selector ++ params equals full calldata", () => {
    const call: PayoutCall = { payee: AGENT_A, amountUnits: 12_345n, hcsTopicId: TOPIC, gradeSeq: 42n };
    const params = encodePayoutParams(call);
    expect(decodePayoutParams(params)).toEqual(call);
    expect(PAYOUT_SELECTOR + params.slice(2)).toBe(payoutCalldata(call));
    expect(PAYOUT_SELECTOR).toBe("0x4cd912ab");
  });

  it("decodes vault reverts to custom error names", () => {
    const data = encodeErrorResult({ abi: payoutVaultAbi, errorName: "NotPayee", args: [STRANGER] });
    expect(vaultRevertName(data)).toBe("NotPayee");
    expect(describeVaultRevert(data)).toBe(`NotPayee(${STRANGER})`);
    expect(describeVaultRevert("0x")).toMatch(/without data/);
    expect(vaultRevertName("0xdeadbeef")).toBeUndefined();
  });
});

describe("preflight mirrors PayoutVault.payout", () => {
  const vault = (over: Partial<VaultSnapshot> = {}): VaultSnapshot => ({
    address: VAULT,
    token: VAULT,
    tokenSymbol: "USDC",
    tokenDecimals: 6,
    owner: ACCOUNT,
    balance: 100_000_000n,
    perPayoutCap: 50_000_000n,
    epochCap: 120_000_000n,
    epochLength: 86_400n,
    genesis: 0n,
    currentEpoch: 0n,
    paidInCurrentEpoch: 0n,
    payees: { [AGENT_A]: true, [STRANGER]: false },
    ...over,
  });
  const call = (over: Partial<PayoutCall> = {}): PayoutCall => ({ payee: AGENT_A, amountUnits: 10_000_000n, hcsTopicId: TOPIC, gradeSeq: 1n, ...over });
  const ctx = { paid: false, existing: [], pendingUnits: 0n };

  it("allows a registered payee within caps", () => {
    const r = preflight(call(), { ...ctx, vault: vault() });
    expect(r).toEqual({ ok: true, rejections: [], warnings: [] });
  });

  it("rejects unregistered payee, over cap, zero, already paid", () => {
    const codes = (c: PayoutCall, extra = {}) => preflight(c, { ...ctx, vault: vault(), ...extra }).rejections.map((x) => x.code);
    expect(codes(call({ payee: STRANGER }))).toEqual(["NOT_PAYEE"]);
    expect(codes(call({ amountUnits: 50_000_001n }))).toEqual(["OVER_PAYOUT_CAP"]);
    expect(codes(call({ amountUnits: 0n }))).toEqual(["ZERO_AMOUNT"]);
    expect(codes(call(), { paid: true })).toEqual(["ALREADY_PAID"]);
    expect(codes(call({ amountUnits: 130_000_000n }), { vault: vault({ perPayoutCap: 200_000_000n }) })).toEqual(["OVER_EPOCH_CAP_ALWAYS"]);
  });

  it("rejects a grade that already has a live request", () => {
    const rec = { txId: 3n, status: "PENDING" } as PayoutRecord;
    const r = preflight(call(), { ...ctx, vault: vault(), existing: [rec] });
    expect(r.rejections.map((x) => x.code)).toEqual(["ALREADY_REQUESTED"]);
    const cancelled = preflight(call(), { ...ctx, vault: vault(), existing: [{ ...rec, status: "CANCELLED" }] });
    expect(cancelled.ok).toBe(true);
  });

  it("warns (does not reject) on conditions that may clear before the timelock ends", () => {
    const r = preflight(call({ amountUnits: 40_000_000n }), {
      ...ctx,
      vault: vault({ paidInCurrentEpoch: 100_000_000n, balance: 30_000_000n }),
      pendingUnits: 5_000_000n,
    });
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toEqual(["EPOCH_CAP_NOW", "LOW_BALANCE"]);
  });
});

describe("status mapping", () => {
  const rec = (status: PayoutRecord["status"]) => ({ status, releaseTime: 100n }) as PayoutRecord;
  it("maps Account TxStatus to request states and HCS payout statuses", () => {
    expect(requestStateOf(rec("PENDING"), 50n)).toEqual({ kind: "pending", releaseTime: 100n, ready: false });
    expect(requestStateOf(rec("PENDING"), 100n)).toEqual({ kind: "pending", releaseTime: 100n, ready: true });
    expect(payoutStatusOf(requestStateOf(rec("PENDING"), 0n))).toBe("requested");
    expect(payoutStatusOf(requestStateOf(rec("EXECUTING"), 0n))).toBe("approved");
    expect(payoutStatusOf(requestStateOf(rec("COMPLETED"), 0n))).toBe("executed");
    expect(payoutStatusOf(requestStateOf(rec("CANCELLED"), 0n))).toBe("cancelled");
    expect(requestStateOf(rec("FAILED"), 0n, "NotPayee(0x1)")).toEqual({ kind: "rejected", reason: "NotPayee(0x1)", onChain: true });
  });

  it("toPayoutRecord keeps only vault.payout records", () => {
    const base = {
      txId: 1n,
      releaseTime: 5n,
      status: 1,
      message: "0x",
      resultHash: `0x${"0".repeat(64)}`,
      payment: { recipient: ACCOUNT, nativeTokenAmount: 0n, erc20TokenAddress: ACCOUNT, erc20TokenAmount: 0n },
      params: {
        requester: SETTLER,
        target: VAULT,
        value: 0n,
        gasLimit: 0n,
        operationType: "0x00",
        executionSelector: PAYOUT_SELECTOR,
        executionParams: encodePayoutParams({ payee: AGENT_A, amountUnits: 1n, hcsTopicId: TOPIC, gradeSeq: 9n }),
      },
    } as never;
    const r = toPayoutRecord(base, VAULT)!;
    expect(r.status).toBe("PENDING");
    expect(r.gradeId).toBe(gradeIdOf(TOPIC, 9));
    expect(toPayoutRecord({ ...(base as object), params: { ...(base as { params: object }).params, target: ACCOUNT } } as never, VAULT)).toBeUndefined();
  });
});

describe("TreasuryClient on the delayed path", () => {
  it("classifies obviously bad payouts as rejected without sending a transaction", async () => {
    const { chain, client } = setup();
    const res = await client.requestPayout({ payee: STRANGER, amountUnits: 1n, hcsTopicId: TOPIC, gradeSeq: 1 });
    expect(res.status).toBe("rejected");
    expect(chain.sent).toBe(0);
  });

  it("holds an allowed payout in the timelock, then pays it after approval", async () => {
    const { chain, client } = setup();
    const res = await client.requestPayout({ payee: AGENT_A, amountUnits: 10_000_000n, hcsTopicId: TOPIC, gradeSeq: 1 });
    expect(res.status).toBe("requested");
    expect(await client.approveReady()).toEqual([]); // nothing ready yet
    const [view] = await client.listRequests();
    expect(view!.state).toEqual({ kind: "pending", releaseTime: chain.time + TIMELOCK, ready: false });

    chain.time += TIMELOCK;
    const [item] = await client.approveReady();
    expect(item).toMatchObject({ action: "approved", status: "COMPLETED" });
    expect(await chain.isPaid(gradeIdOf(TOPIC, 1))).toBe(true);
    expect((await client.listRequests())[0]!.state.kind).toBe("completed");
  });

  it("a forced bad request is accepted by the Account and rejected on-chain by the vault", async () => {
    const { chain, client } = setup();
    const res = await client.requestPayout({ payee: STRANGER, amountUnits: 1_000_000n, hcsTopicId: TOPIC, gradeSeq: 2 }, { force: true });
    expect(res.status).toBe("requested");
    chain.time += TIMELOCK;
    const [item] = await client.approveReady();
    expect(item).toMatchObject({ action: "approved", status: "FAILED", reason: `NotPayee(${STRANGER})` });
    const [view] = await client.listRequests();
    expect(view!.state).toEqual({ kind: "rejected", reason: `NotPayee(${STRANGER})`, onChain: true });
  });

  it("cancelDoomed cancels instead of approving a request the vault would reject", async () => {
    const { chain, client } = setup();
    await client.requestPayout({ payee: STRANGER, amountUnits: 1n, hcsTopicId: TOPIC, gradeSeq: 3 }, { force: true });
    chain.time += TIMELOCK;
    const [item] = await client.approveReady({ cancelDoomed: true });
    expect(item).toMatchObject({ action: "cancelled" });
    expect(chain.records[0]!.status).toBe("CANCELLED");
  });

  it("cancel marks the request cancelled", async () => {
    const { chain, client } = setup();
    await client.requestPayout({ payee: AGENT_A, amountUnits: 1n, hcsTopicId: TOPIC, gradeSeq: 4 });
    await client.cancel(1n);
    expect((await client.listRequests())[0]!.state.kind).toBe("cancelled");
    chain.time += TIMELOCK;
    expect(await client.approveReady()).toEqual([]);
  });

  it("status() matches the dashboard contract with pending/ready/completed/rejected", async () => {
    const { chain, client } = setup();
    await client.relay([
      { topicId: TOPIC, seq: 10, grade: grade("alpha", "5000000"), payee: AGENT_A },
      { topicId: TOPIC, seq: 11, grade: grade("beta", "7000000"), payee: AGENT_B },
    ]);
    await client.requestPayout({ payee: STRANGER, amountUnits: 1n, hcsTopicId: TOPIC, gradeSeq: 12 }, { force: true });
    chain.time += TIMELOCK;
    await chain.approve(1n);
    await chain.approve(3n);
    const s = await client.status();
    expect(s.configured).toBe(true);
    expect(s.network).toBe("base-sepolia");
    expect(s.account.timelockSec).toBe(86_400);
    expect(s.vault.payees).toEqual([
      { address: AGENT_A, agentId: "alpha" },
      { address: AGENT_B, agentId: "beta" },
    ]);
    expect(s.vault.epochEndsAt).toBe(new Date(Number(chain.genesis + 2n * 86_400n) * 1000).toISOString());
    expect(s.requests.map((r) => [r.id, r.status, r.reason])).toEqual([
      ["1", "completed", undefined],
      ["2", "ready", undefined],
      ["3", "rejected", "NotPayee"],
    ]);
    expect(s.requests[0]).toMatchObject({ agentId: "alpha", amountUnits: "5000000", gradeSeq: 10, hcsTopicId: TOPIC });
    expect(s.requests[0]!.requestedAt).toBe(new Date(1_000_000 * 1000).toISOString());
  });
});

describe("relayer", () => {
  const inputs = [
    { grade: grade("alpha", "5000000"), hcsTopicId: TOPIC, sequenceNumber: 20 },
    { grade: grade("beta", "0"), hcsTopicId: TOPIC, sequenceNumber: 21 },
    { grade: grade("gamma", "1000000"), hcsTopicId: TOPIC, sequenceNumber: 22 },
    { grade: grade("delta", "1000000"), hcsTopicId: TOPIC, sequenceNumber: 23 },
  ];
  const payeeOf = (id: string) => ({ alpha: AGENT_A, beta: AGENT_B, delta: STRANGER })[id];

  it("requests payouts, skips zero rewards and unknown payees, and preflight-rejects unregistered payees", async () => {
    const { chain, client } = setup();
    const res = await relayGrades(client, inputs, { payeeOf });
    expect(res.messages.map((m) => [m.agentId, m.status])).toEqual([
      ["alpha", "requested"],
      ["delta", "rejected"],
    ]);
    expect(res.messages[0]!.evmTxHash).toMatch(/^0x/);
    expect(res.messages[1]!.evmTxHash).toBeUndefined();
    expect(res.skipped.map((s) => s.agentId).sort()).toEqual(["beta", "gamma"]);
    expect(chain.sent).toBe(1);
  });

  it("is idempotent across runs and across a lost state file", async () => {
    const { chain, store, client } = setup();
    await relayGrades(client, inputs, { payeeOf });
    const again = await relayGrades(client, inputs, { payeeOf });
    expect(again.messages).toEqual([]);
    expect(chain.sent).toBe(1);

    const fresh = new TreasuryClient(chain, new MemoryStateStore(), { knownPayees: [AGENT_A] });
    const lost = await relayGrades(fresh, inputs.slice(0, 1), { payeeOf });
    expect(lost.messages).toEqual([]);
    expect(chain.sent).toBe(1);
    expect(store.all().length).toBe(2);
  });

  it("never re-requests a paid grade", async () => {
    const { chain, client } = setup();
    chain.paid.add(gradeIdOf(TOPIC, 20));
    const res = await relayGrades(client, inputs.slice(0, 1), { payeeOf });
    expect(res.messages).toEqual([]);
    expect(res.skipped[0]!.reason).toBe("already paid");
    expect(chain.sent).toBe(0);
  });

  it("retries a preflight rejection once the payee is registered", async () => {
    const { chain, client } = setup();
    const first = await relayGrades(client, inputs.slice(3), { payeeOf });
    expect(first.messages[0]!.status).toBe("rejected");
    const same = await relayGrades(client, inputs.slice(3), { payeeOf });
    expect(same.messages).toEqual([]);
    chain.payees.add(STRANGER);
    const later = await relayGrades(client, inputs.slice(3), { payeeOf });
    expect(later.messages[0]!.status).toBe("requested");
  });

  it("reports executed and on-chain rejected outcomes after approval", async () => {
    const { chain, client } = setup();
    await relayGrades(client, inputs.slice(0, 1), { payeeOf });
    chain.time += TIMELOCK;
    chain.payees.delete(AGENT_A); // governance removed the payee during the timelock
    await client.approveReady();
    const updates = await collectStatusUpdates(client);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ type: "payout", agentId: "alpha", gradeSeq: 20, status: "rejected" });
    expect(updates[0]!.detail).toContain("NotPayee");
    expect(updates[0]!.evmTxHash).toMatch(/^0x/);
    expect(await collectStatusUpdates(client)).toEqual([]);
  });

  it("relay() (services PayoutRelay) returns new requests then status changes", async () => {
    const { chain, client } = setup();
    const g = [{ topicId: TOPIC, seq: 30, grade: grade("alpha", "2000000"), payee: AGENT_A }];
    expect((await client.relay(g)).map((m) => m.status)).toEqual(["requested"]);
    chain.time += TIMELOCK;
    await client.approveReady();
    expect((await client.relay(g)).map((m) => m.status)).toEqual(["executed"]);
    expect(await client.relay(g)).toEqual([]);
  });
});

describe("governance plan", () => {
  const pc = undefined as unknown as PublicClient; // the SDK encoders do not use the client
  const defs = ACCOUNT;

  it("role hashes are keccak256(name) and agree with the SDK's CORE_ROLE_HASHES", () => {
    expect(OWNER_ROLE).toBe(keccak256(toHex("OWNER_ROLE")));
    expect(OWNER_ROLE).toBe((CORE_ROLE_HASHES as Record<string, string>).OWNER_ROLE);
  });

  it("payout supports only the time-delay actions (no meta path can skip the timelock)", () => {
    const payout = GOVERNED_FUNCTIONS.find((f) => f.selector === PAYOUT_SELECTOR)!;
    expect([...payout.actions].sort()).toEqual([TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.EXECUTE_TIME_DELAY_CANCEL]);
  });

  it("separates duties: requester cannot approve, approver cannot request", () => {
    const g = roleGrants();
    const has = (role: Hex, action: number) => g.some((x) => x.role === role && x.selector === PAYOUT_SELECTOR && x.actions.includes(action as never));
    expect(has(PAYOUT_REQUESTER_ROLE, TxAction.EXECUTE_TIME_DELAY_REQUEST)).toBe(true);
    expect(has(PAYOUT_REQUESTER_ROLE, TxAction.EXECUTE_TIME_DELAY_APPROVE)).toBe(false);
    expect(has(PAYOUT_APPROVER_ROLE, TxAction.EXECUTE_TIME_DELAY_APPROVE)).toBe(true);
    expect(has(PAYOUT_APPROVER_ROLE, TxAction.EXECUTE_TIME_DELAY_REQUEST)).toBe(false);
    expect(g.some((x) => x.selector === PAYOUT_SELECTOR && (x.role === OWNER_ROLE))).toBe(false);
    for (const x of g) {
      const sign = bitmap(x.actions) & 0b111000;
      const exec = bitmap(x.actions) & 0b111000000;
      expect(sign && exec).toBeFalsy(); // EngineBlox rejects ConflictingMetaTxPermissions
    }
  });

  it("guard plan registers and whitelists once, then is a no-op", () => {
    const first = guardConfigPlan(pc, defs, VAULT, { registered: new Set(), whitelisted: new Map() });
    expect(first.map((a) => a.actionType)).toEqual([2, 0, 2, 0, 2, 0].map((n) => n as GuardConfigActionType));
    const registered = new Set(GOVERNED_FUNCTIONS.map((f) => f.selector.toLowerCase()));
    const whitelisted = new Map(GOVERNED_FUNCTIONS.map((f) => [f.selector.toLowerCase(), [VAULT]]));
    expect(guardConfigPlan(pc, defs, VAULT, { registered, whitelisted })).toEqual([]);
  });

  it("role plan creates roles before granting, and is skipped when present", () => {
    const plan = roleConfigPlan(pc, defs, { settler: SETTLER, approver: AGENT_B }, { requesterRoleExists: false, approverRoleExists: false, ownerGrantsExist: false });
    expect(plan[0]!.actionType).toBe(RoleConfigActionType.CREATE_ROLE);
    expect(plan[1]!.actionType).toBe(RoleConfigActionType.ADD_WALLET);
    expect(plan).toHaveLength(14);
    expect(roleConfigPlan(pc, defs, { settler: SETTLER, approver: AGENT_B }, { requesterRoleExists: true, approverRoleExists: true, ownerGrantsExist: true })).toEqual([]);
  });
});

describe("config", () => {
  const base = { SETTLER_PRIVATE_KEY: "1".repeat(64), APPROVER_PRIVATE_KEY: "2".repeat(64) };
  it("defaults to Base Sepolia USDC and a 1-day timelock", () => {
    const env = loadTreasuryEnv(base);
    expect(env.USDC_ADDRESS).toBe("0x036CbD53842c5426634e7929541eC2318f3dCF7e");
    expect(env.TIMELOCK_SEC).toBe(86_400);
    expect(env.SETTLER_PRIVATE_KEY).toBe(`0x${"1".repeat(64)}`);
  });
  it("refuses a timelock below BasicAccount's 1-day minimum and malformed keys", () => {
    expect(() => loadTreasuryEnv({ ...base, TIMELOCK_SEC: "60" })).toThrow(/TIMELOCK_SEC/);
    expect(() => loadTreasuryEnv({ ...base, SETTLER_PRIVATE_KEY: "nope" })).toThrow(/SETTLER_PRIVATE_KEY/);
  });
  it("parses payee lists", () => {
    const env = loadTreasuryEnv({ ...base, PAYEES: `${AGENT_A.toLowerCase()}, ${AGENT_B}` });
    expect(env.PAYEES).toEqual([AGENT_A, AGENT_B]);
  });
});

describe("env example", () => {
  it("packages/treasury/.env.example parses once keys are filled", async () => {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(new URL("../.env.example", import.meta.url), "utf8");
    const env: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (m) env[m[1]!] = m[2]!;
    }
    env.SETTLER_PRIVATE_KEY = "3".repeat(64);
    env.APPROVER_PRIVATE_KEY = "4".repeat(64);
    const parsed = loadTreasuryEnv(env);
    expect(parsed.TREASURY_START_BLOCK).toBeUndefined();
    expect(parsed.BLOX_ACCOUNT_ADDRESS).toBeUndefined();
    expect(parsed.OWNER_PRIVATE_KEY).toBeUndefined();
    expect(parsed.PAYEES).toEqual([]);
  });

  it("does not re-request a grade the vault rejected on-chain", async () => {
    const { chain, client } = setup();
    const inputs = [{ grade: grade("alpha", "1000000"), hcsTopicId: TOPIC, sequenceNumber: 40 }];
    await relayGrades(client, inputs, { payeeOf: () => AGENT_A });
    chain.time += TIMELOCK;
    chain.balance = 0n; // vault unfunded -> TransferFailed at execution
    await client.approveReady();
    const [update] = await collectStatusUpdates(client);
    expect(update).toMatchObject({ status: "rejected" });
    expect(update!.detail).toContain("TransferFailed");
    const sentBefore = chain.sent;
    const again = await relayGrades(client, inputs, { payeeOf: () => AGENT_A });
    expect(again.messages).toEqual([]);
    expect(chain.sent).toBe(sentBefore);
  });
});
