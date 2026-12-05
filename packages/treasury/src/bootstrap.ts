import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import {
  ALL_ERROR_ABI,
  BasicFactory,
  GuardController,
  MetaTransactionSigner,
  RuntimeRBAC,
  TxAction,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  GUARD_CONTROLLER_OPERATION_TYPES as GC_OPS,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RBAC,
  RUNTIME_RBAC_OPERATION_TYPES as RBAC_OPS,
  basicFactorySendGasLimit,
  getOfficialAddress,
  getOfficialBasicMint,
  guardConfigBatchExecutionParams,
  metaTxDeadlineFor,
  resolveOfficialNetwork,
  roleConfigBatchExecutionParams,
  type MetaTransaction,
  type OfficialAddressesFile,
  type ResolvedOfficialNetwork,
} from "@bloxchain/sdk";
import { getAddress, isAddressEqual, type Address, type Hex, type WalletClient } from "viem";
import { addressOf, makeClients, type Clients } from "./chain.js";
import { BASE_SEPOLIA_CHAIN_ID, explorerAddress, explorerTx, type TreasuryEnv } from "./config.js";
import {
  GOVERNED_FUNCTIONS,
  OWNER_ROLE,
  PAYOUT_APPROVER_ROLE,
  PAYOUT_REQUESTER_ROLE,
  guardConfigPlan,
  roleConfigPlan,
} from "./governance.js";
import {
  GOVERNANCE_OPERATION_TYPE,
  SET_CAPS_SELECTOR,
  SET_PAYEE_SELECTOR,
  encodeSetCapsParams,
  encodeSetPayeeParams,
  payoutVaultAbi,
} from "./vault.js";

export type Log = (line: string) => void;

/** The official Base Sepolia deployment as shipped in @bloxchain/contracts (CreateX same-address catalog). */
export function officialBaseSepolia(): ResolvedOfficialNetwork {
  return resolveOfficialNetwork(official as unknown as OfficialAddressesFile, BASE_SEPOLIA_CHAIN_ID);
}

interface Ctx {
  env: TreasuryEnv;
  clients: Clients;
  owner: WalletClient;
  ownerAddress: Address;
  settlerAddress: Address;
  approverAddress: Address;
  network: ResolvedOfficialNetwork;
  log: Log;
}

export interface BootstrapResult {
  account: Address;
  vault: Address;
  txs: { step: string; hash: Hex }[];
}

/**
 * Idempotent setup of the governed treasury on Base Sepolia:
 *  1. mint a BasicAccount through the official BasicFactory (deterministic: re-runs find it);
 *  2. deploy PayoutVault with owner = the Account (skipped when PAYOUT_VAULT_ADDRESS is set);
 *  3. guard config: register payout/setPayee/setCaps and whitelist the vault as their only target;
 *  4. role config: PAYOUT_REQUESTER (settler) and PAYOUT_APPROVER roles, owner/broadcaster governance grants;
 *  5. register agent payees in the vault through owner-signed governance.
 * Every write is checked for inner success (a mined Bloxchain tx can still carry a FAILED record).
 */
export async function bootstrap(env: TreasuryEnv, log: Log = console.log): Promise<BootstrapResult> {
  const clients = makeClients(env);
  if (!clients.owner) throw new Error("OWNER_PRIVATE_KEY is required for bootstrap (it mints and owns the Account).");
  const chainId = await clients.publicClient.getChainId();
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) throw new Error(`RPC is chain ${chainId}, expected Base Sepolia (84532)`);
  const ctx: Ctx = {
    env,
    clients,
    owner: clients.owner,
    ownerAddress: addressOf(clients.owner),
    settlerAddress: addressOf(clients.settler),
    approverAddress: addressOf(clients.approver),
    network: officialBaseSepolia(),
    log,
  };
  assertDistinctKeys(ctx);
  const txs: BootstrapResult["txs"] = [];

  const account = await ensureAccount(ctx, txs);
  const vault = await ensureVault(ctx, account, txs);
  await ensureGuardConfig(ctx, account, vault, txs);
  await ensureRoles(ctx, account, txs);
  const payees = env.PAYEES;
  if (payees.length) await setPayees(ctx, account, vault, payees, true, txs);

  log("");
  log("Treasury ready. Add to .env:");
  log(`  BLOX_ACCOUNT_ADDRESS=${account}`);
  log(`  PAYOUT_VAULT_ADDRESS=${vault}`);
  log(`Account: ${explorerAddress(account)}`);
  log(`Vault:   ${explorerAddress(vault)}`);
  log(`Fund the vault with Base Sepolia USDC (${env.USDC_ADDRESS}) by sending it to the vault address.`);
  for (const t of txs) log(`  ${t.step}: ${explorerTx(t.hash)}`);
  return { account, vault, txs };
}

function assertDistinctKeys(ctx: Ctx) {
  const set = new Set([ctx.ownerAddress, ctx.settlerAddress, ctx.approverAddress].map((a) => a.toLowerCase()));
  if (set.size !== 3) throw new Error("owner, settler and approver must be three different keys (separation of duties)");
  const recovery = ctx.env.RECOVERY_ADDRESS;
  if (recovery && [ctx.settlerAddress, ctx.approverAddress].some((a) => isAddressEqual(a, recovery))) {
    throw new Error("RECOVERY_ADDRESS must not be a hot key (settler/approver)");
  }
}

async function ensureAccount(ctx: Ctx, txs: BootstrapResult["txs"]): Promise<Address> {
  const { publicClient, chain } = ctx.clients;
  const { factory, implementation } = getOfficialBasicMint(ctx.network);
  const basic = new BasicFactory(publicClient, ctx.owner, factory, chain, basicFactorySendGasLimit(ctx.network));
  const onChainImpl = await basic.implementation();
  if (!isAddressEqual(onChainImpl, implementation)) {
    throw new Error(`BasicFactory ${factory} clones ${onChainImpl}, catalog says ${implementation}`);
  }
  ctx.log(`Official BasicFactory ${factory} -> BasicAccount ${implementation} (catalog ${ctx.network.catalog})`);

  let account = ctx.env.BLOX_ACCOUNT_ADDRESS;
  if (!account) {
    const inputs = { deployer: ctx.ownerAddress, initialOwner: ctx.ownerAddress, index: ctx.env.BLOX_ACCOUNT_INDEX };
    const predicted = await basic.predictClone(inputs);
    if (await basic.isClone(predicted)) {
      ctx.log(`Account already minted at ${predicted} (index ${inputs.index})`);
      account = predicted;
    } else {
      const recovery = ctx.env.RECOVERY_ADDRESS;
      if (!recovery) throw new Error("RECOVERY_ADDRESS is required to mint the Account");
      ctx.log(`Minting governed Account (owner ${ctx.ownerAddress}, broadcaster ${ctx.settlerAddress}, timelock ${ctx.env.TIMELOCK_SEC}s)...`);
      const res = await basic.cloneBloxDeterministic(
        {
          initialOwner: ctx.ownerAddress,
          broadcaster: ctx.settlerAddress,
          recovery,
          timeLockPeriodSec: BigInt(ctx.env.TIMELOCK_SEC),
          index: inputs.index,
        },
        { from: ctx.ownerAddress },
      );
      const receipt = await res.wait();
      if (receipt.status !== "success") throw new Error(`cloneBloxDeterministic reverted: ${explorerTx(res.hash)}`);
      account = basic.cloneAddressFromReceipt(receipt) ?? predicted;
      txs.push({ step: "mint Account (BasicFactory.cloneBloxDeterministic)", hash: res.hash });
      ctx.log(`  minted ${account}: ${explorerTx(res.hash)}`);
    }
  }
  if (!(await basic.isClone(account))) throw new Error(`${account} was not minted by the official BasicFactory`);

  const reader = new GuardController(publicClient, undefined, account, chain, ctx.ownerAddress);
  const [owner, broadcasters, timelock] = await Promise.all([reader.owner(), reader.getBroadcasters(), reader.getTimeLockPeriodSec()]);
  if (!isAddressEqual(owner, ctx.ownerAddress)) throw new Error(`Account owner is ${owner}, not OWNER_PRIVATE_KEY's address`);
  if (!broadcasters.some((b) => isAddressEqual(b, ctx.settlerAddress))) {
    throw new Error(`Settler ${ctx.settlerAddress} is not a broadcaster of ${account} (broadcasters: ${broadcasters.join(", ")})`);
  }
  if (Number(timelock) !== ctx.env.TIMELOCK_SEC) {
    ctx.log(`  note: Account timelock is ${timelock}s (TIMELOCK_SEC=${ctx.env.TIMELOCK_SEC}); change it via SecureOwnable's timelock update flow.`);
  }
  return account;
}

async function ensureVault(ctx: Ctx, account: Address, txs: BootstrapResult["txs"]): Promise<Address> {
  const { publicClient, settler, chain } = ctx.clients;
  let vault = ctx.env.PAYOUT_VAULT_ADDRESS;
  if (!vault) {
    const artifact = await loadVaultArtifact(ctx.env.PAYOUT_VAULT_ARTIFACT);
    ctx.log("Deploying PayoutVault (owner = Account)...");
    const hash = await settler.deployContract({
      abi: payoutVaultAbi,
      bytecode: artifact,
      args: [ctx.env.USDC_ADDRESS, account, BigInt(ctx.env.PER_PAYOUT_CAP_UNITS), BigInt(ctx.env.EPOCH_CAP_UNITS), BigInt(ctx.env.EPOCH_LENGTH_SEC)],
      account: settler.account!,
      chain,
    } as never);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`PayoutVault deploy failed: ${explorerTx(hash)}`);
    vault = getAddress(receipt.contractAddress);
    txs.push({ step: "deploy PayoutVault", hash });
    ctx.log(`  vault ${vault}: ${explorerTx(hash)}`);
  }
  const [owner, token] = await Promise.all([
    publicClient.readContract({ address: vault, abi: payoutVaultAbi, functionName: "owner" }),
    publicClient.readContract({ address: vault, abi: payoutVaultAbi, functionName: "token" }),
  ]);
  if (!isAddressEqual(owner, account)) throw new Error(`PayoutVault ${vault} is owned by ${owner}, not the Account ${account}`);
  if (!isAddressEqual(token, ctx.env.USDC_ADDRESS)) throw new Error(`PayoutVault token is ${token}, expected USDC_ADDRESS ${ctx.env.USDC_ADDRESS}`);
  return vault;
}

export async function loadVaultArtifact(path?: string): Promise<Hex> {
  const here = dirname(fileURLToPath(import.meta.url));
  const file = path ?? resolve(here, "../../../contracts/out/PayoutVault.sol/PayoutVault.json");
  let json: { bytecode?: { object?: string } };
  try {
    json = JSON.parse(await readFile(file, "utf8"));
  } catch {
    throw new Error(`PayoutVault artifact not found at ${file}. Run \`forge build\` in contracts/ first.`);
  }
  const code = json.bytecode?.object;
  if (!code || code === "0x") throw new Error(`No bytecode in ${file}`);
  return (code.startsWith("0x") ? code : `0x${code}`) as Hex;
}

/** Owner (cold key) signs a one-shot meta-tx; the settler (broadcaster) submits it. Used for governance only. */
async function ownerSignedMetaTx(
  ctx: Ctx,
  account: Address,
  p: { handlerSelector: Hex; target: Address; executionSelector: Hex; executionParams: Hex; operationType: Hex; gasLimit: bigint },
): Promise<MetaTransaction> {
  const { publicClient, chain } = ctx.clients;
  const ownerGc = new GuardController(publicClient, ctx.owner, account, chain);
  const deadline = await metaTxDeadlineFor(publicClient, 900);
  const metaTxParams = await ownerGc.createMetaTxParams(
    account,
    p.handlerSelector,
    TxAction.SIGN_META_REQUEST_AND_APPROVE,
    deadline,
    0n,
    ctx.ownerAddress,
  );
  const signer = new MetaTransactionSigner(publicClient, ctx.owner, account, chain);
  const unsigned = await signer.createUnsignedMetaTransactionForNew(
    {
      requester: ctx.ownerAddress,
      target: p.target,
      value: 0n,
      gasLimit: p.gasLimit,
      operationType: p.operationType,
      executionSelector: p.executionSelector,
      executionParams: p.executionParams,
    },
    metaTxParams,
  );
  return signer.signMetaTransactionWithWallet(unsigned);
}

async function ensureGuardConfig(ctx: Ctx, account: Address, vault: Address, txs: BootstrapResult["txs"]) {
  const { publicClient, settler, chain } = ctx.clients;
  const reader = new GuardController(publicClient, undefined, account, chain, ctx.ownerAddress);
  const registered = new Set((await reader.getSupportedFunctions()).map((s) => s.toLowerCase()));
  const whitelisted = new Map<string, string[]>();
  for (const fn of GOVERNED_FUNCTIONS) {
    if (registered.has(fn.selector.toLowerCase())) {
      whitelisted.set(fn.selector.toLowerCase(), await reader.getFunctionWhitelistTargets(fn.selector));
    }
  }
  const definitions = getOfficialAddress(ctx.network, "GuardControllerDefinitions");
  const actions = guardConfigPlan(publicClient, definitions, vault, { registered, whitelisted });
  if (!actions.length) {
    ctx.log("Guard config already in place (payout/setPayee/setCaps registered, vault whitelisted).");
    return;
  }
  ctx.log(`Guard config batch: ${actions.length} action(s) (register vault functions, whitelist vault)...`);
  const metaTx = await ownerSignedMetaTx(ctx, account, {
    handlerSelector: GC.GUARD_CONFIG_BATCH_META_SELECTOR,
    target: account,
    executionSelector: GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
    executionParams: guardConfigBatchExecutionParams(publicClient, definitions, actions),
    operationType: GC_OPS.CONTROLLER_CONFIG_BATCH,
    gasLimit: 0n,
  });
  const gc = new GuardController(publicClient, settler, account, chain);
  const res = await gc.guardConfigBatchRequestAndApprove(metaTx, { from: ctx.settlerAddress });
  await gc.waitForTransactionAndAssertInner(res, { abi: ALL_ERROR_ABI as readonly unknown[] });
  txs.push({ step: "guard config (allowlist PayoutVault functions)", hash: res.hash });
  ctx.log(`  ${explorerTx(res.hash)}`);
}

async function ensureRoles(ctx: Ctx, account: Address, txs: BootstrapResult["txs"]) {
  const { publicClient, settler, chain } = ctx.clients;
  const reader = new RuntimeRBAC(publicClient, undefined, account, chain, ctx.ownerAddress);
  const roles = new Set((await reader.getSupportedRoles()).map((r) => r.toLowerCase()));
  const ownerPerms = (await reader.getActiveRolePermissions(OWNER_ROLE)) as { functionSelector: Hex }[];
  const skip = {
    requesterRoleExists: roles.has(PAYOUT_REQUESTER_ROLE.toLowerCase()),
    approverRoleExists: roles.has(PAYOUT_APPROVER_ROLE.toLowerCase()),
    ownerGrantsExist: ownerPerms.some((p) => p.functionSelector.toLowerCase() === SET_PAYEE_SELECTOR.toLowerCase()),
  };
  if (skip.requesterRoleExists) await assertHolder(reader, PAYOUT_REQUESTER_ROLE, ctx.settlerAddress, "PAYOUT_REQUESTER");
  if (skip.approverRoleExists) await assertHolder(reader, PAYOUT_APPROVER_ROLE, ctx.approverAddress, "PAYOUT_APPROVER");
  const definitions = getOfficialAddress(ctx.network, "RuntimeRBACDefinitions");
  const actions = roleConfigPlan(publicClient, definitions, { settler: ctx.settlerAddress, approver: ctx.approverAddress }, skip);
  if (!actions.length) {
    ctx.log("Roles already in place (requester, approver, owner governance grants).");
    return;
  }
  ctx.log(`Role config batch: ${actions.length} action(s)...`);
  const metaTx = await ownerSignedMetaTx(ctx, account, {
    handlerSelector: RBAC.ROLE_CONFIG_BATCH_META_SELECTOR,
    target: account,
    executionSelector: RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
    executionParams: roleConfigBatchExecutionParams(publicClient, definitions, actions),
    operationType: RBAC_OPS.ROLE_CONFIG_BATCH,
    gasLimit: 0n,
  });
  const rbac = new RuntimeRBAC(publicClient, settler, account, chain);
  const res = await rbac.roleConfigBatchRequestAndApprove(metaTx, { from: ctx.settlerAddress });
  await rbac.waitForTransactionAndAssertInner(res, { abi: ALL_ERROR_ABI as readonly unknown[] });
  txs.push({ step: "role config (requester / approver / governance grants)", hash: res.hash });
  ctx.log(`  ${explorerTx(res.hash)}`);
}

async function assertHolder(reader: RuntimeRBAC, role: Hex, expected: Address, name: string) {
  if (!(await reader.hasRole(role, expected))) {
    const holders = await reader.getAuthorizedWallets(role);
    throw new Error(`${name} role is held by ${holders.join(", ") || "nobody"}, not ${expected}. Rotate it with a role config batch.`);
  }
}

/** Owner-governed payee registry change (owner signs, broadcaster submits). Skips no-ops. */
async function setPayees(ctx: Ctx, account: Address, vault: Address, payees: readonly Address[], allowed: boolean, txs: BootstrapResult["txs"]) {
  const { publicClient, settler, chain } = ctx.clients;
  const gc = new GuardController(publicClient, settler, account, chain);
  for (const payee of payees) {
    const current = await publicClient.readContract({ address: vault, abi: payoutVaultAbi, functionName: "isPayee", args: [payee] });
    if (current === allowed) {
      ctx.log(`Payee ${payee} already ${allowed ? "registered" : "removed"}.`);
      continue;
    }
    const metaTx = await ownerSignedMetaTx(ctx, account, {
      handlerSelector: GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      target: vault,
      executionSelector: SET_PAYEE_SELECTOR,
      executionParams: encodeSetPayeeParams(payee, allowed),
      operationType: GOVERNANCE_OPERATION_TYPE,
      gasLimit: 200_000n,
    });
    const res = await gc.requestAndApproveExecution(metaTx, { from: ctx.settlerAddress });
    await gc.waitForTransactionAndAssertInner(res, { abi: payoutVaultAbi as unknown as readonly unknown[] });
    txs.push({ step: `${allowed ? "register" : "remove"} payee ${payee}`, hash: res.hash });
    ctx.log(`${allowed ? "Registered" : "Removed"} payee ${payee}: ${explorerTx(res.hash)}`);
  }
}

async function governanceCtx(env: TreasuryEnv, log: Log): Promise<Ctx> {
  const clients = makeClients(env);
  if (!clients.owner) throw new Error("OWNER_PRIVATE_KEY is required for governance actions.");
  return {
    env,
    clients,
    owner: clients.owner,
    ownerAddress: addressOf(clients.owner),
    settlerAddress: addressOf(clients.settler),
    approverAddress: addressOf(clients.approver),
    network: officialBaseSepolia(),
    log,
  };
}

/** CLI: register or remove payees through owner governance. */
export async function governPayees(env: TreasuryEnv, payees: readonly Address[], allowed: boolean, log: Log = console.log) {
  const ctx = await governanceCtx(env, log);
  const txs: BootstrapResult["txs"] = [];
  await setPayees(ctx, requireSet(env.BLOX_ACCOUNT_ADDRESS, "BLOX_ACCOUNT_ADDRESS"), requireSet(env.PAYOUT_VAULT_ADDRESS, "PAYOUT_VAULT_ADDRESS"), payees, allowed, txs);
  return txs;
}

/** CLI: change caps through owner governance. */
export async function governCaps(env: TreasuryEnv, perPayoutCap: bigint, epochCap: bigint, log: Log = console.log) {
  const ctx = await governanceCtx(env, log);
  const account = requireSet(env.BLOX_ACCOUNT_ADDRESS, "BLOX_ACCOUNT_ADDRESS");
  const vault = requireSet(env.PAYOUT_VAULT_ADDRESS, "PAYOUT_VAULT_ADDRESS");
  const { publicClient, settler, chain } = ctx.clients;
  const metaTx = await ownerSignedMetaTx(ctx, account, {
    handlerSelector: GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    target: vault,
    executionSelector: SET_CAPS_SELECTOR,
    executionParams: encodeSetCapsParams(perPayoutCap, epochCap),
    operationType: GOVERNANCE_OPERATION_TYPE,
    gasLimit: 200_000n,
  });
  const gc = new GuardController(publicClient, settler, account, chain);
  const res = await gc.requestAndApproveExecution(metaTx, { from: ctx.settlerAddress });
  await gc.waitForTransactionAndAssertInner(res, { abi: payoutVaultAbi as unknown as readonly unknown[] });
  log(`Caps set to ${perPayoutCap}/${epochCap}: ${explorerTx(res.hash)}`);
  return res.hash;
}

function requireSet(v: Address | undefined, name: string): Address {
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

