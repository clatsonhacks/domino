import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AccountCreateTransaction,
  AccountId,
  Client,
  Hbar,
  KeyList,
  PrivateKey,
  TokenAssociateTransaction,
  TokenId,
} from "@hashgraph/sdk";
import { parsePrivateKey } from "@domino/hedera";
import { SPECIALISTS } from "@domino/agents";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

/**
 * One-time setup. Two steps:
 *
 *   setup:wallets  (offline, no keys needed) generates the Base Sepolia wallets for the Bloxchain
 *                  treasury roles and one payout address per agent, and writes them to .env and
 *                  .domino/wallets.json.
 *   setup:hedera   (needs HEDERA_OPERATOR_ID / HEDERA_OPERATOR_KEY) creates every Hedera testnet
 *                  account from the operator: 4 specialists, resolver, grader, trader, co-signer and
 *                  the trader's 2-of-2 vault; associates the trader and vault with testnet USDC;
 *                  writes .domino/agent-keys.json and the account ids/keys into .env.
 *
 * Both are idempotent: existing values are never overwritten, so re-running only fills gaps.
 * Keys are written to git-ignored files and never printed.
 */

const ENV = ".env";
const EXAMPLE = ".env.example";
const WALLETS = ".domino/wallets.json";
/** Testnet USDC used by the trader's SaucerSwap pool (6 decimals). */
const TESTNET_USDC = "0.0.5449";

type Wallets = Record<string, { address: string; privateKey?: string }>;

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw e;
  }
}

async function writeSecret(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}

/** Set KEY=value in .env only where the key is missing or empty. Creates .env from the example. */
export async function fillEnv(entries: Record<string, string>, path = ENV): Promise<string[]> {
  if (!existsSync(path)) await writeFile(path, existsSync(EXAMPLE) ? await readFile(EXAMPLE, "utf8") : "", { mode: 0o600 });
  const lines = (await readFile(path, "utf8")).split(/\r?\n/);
  const filled: string[] = [];
  for (const [k, v] of Object.entries(entries)) {
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    if (i >= 0) {
      if (lines[i]!.slice(k.length + 1).trim() !== "") continue;
      lines[i] = `${k}=${v}`;
    } else {
      lines.push(`${k}=${v}`);
    }
    filled.push(k);
  }
  await writeFile(path, lines.join("\n"), { mode: 0o600 });
  return filled;
}

async function readEnvFile(path = ENV): Promise<Record<string, string>> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const l of (await readFile(path, "utf8")).split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l);
    if (m && m[2]!.trim() !== "") out[m[1]!] = m[2]!.trim();
  }
  return out;
}

// ------------------------------------------------------------------ EVM wallets

const ROLE_WALLETS = ["owner", "settler", "approver", "recovery", "market-resolver"] as const;

export async function setupWallets(log: (m: string) => void = console.log) {
  const wallets = await readJson<Wallets>(WALLETS, {});
  const ids = [...ROLE_WALLETS, ...SPECIALISTS.map((p) => `payee:${p.id}`)];
  for (const id of ids) {
    if (wallets[id]) continue;
    const pk = generatePrivateKey();
    wallets[id] = { address: privateKeyToAddress(pk), privateKey: pk };
    log(`generated ${id} wallet ${wallets[id]!.address}`);
  }
  await writeSecret(WALLETS, wallets);
  const payees = SPECIALISTS.map((p) => wallets[`payee:${p.id}`]!.address);
  const filled = await fillEnv({
    OWNER_PRIVATE_KEY: wallets.owner!.privateKey!,
    SETTLER_PRIVATE_KEY: wallets.settler!.privateKey!,
    APPROVER_PRIVATE_KEY: wallets.approver!.privateKey!,
    RECOVERY_ADDRESS: wallets.recovery!.address,
    PAYEES: payees.join(","),
    // Domino Markets: the account that reports node outcomes to market contracts (kept apart from the creator).
    MARKET_RESOLVER_KEY: wallets["market-resolver"]!.privateKey!,
    MARKET_RESOLVER_ADDRESS: wallets["market-resolver"]!.address,
    BASE_SEPOLIA_RPC_URL: "https://sepolia.base.org",
  });
  log(`.env: set ${filled.length ? filled.join(", ") : "nothing (already set)"}`);
  log("\nFund these on Base Sepolia (faucets need you, not me):");
  log(`  owner    ${wallets.owner!.address}   ETH (mints the Account, ~16.3M gas)`);
  log(`  settler  ${wallets.settler!.address}   ETH (requests payouts)`);
  log(`  approver ${wallets.approver!.address}   ETH (approves after the timelock)`);
  log("  USDC for the vault: send test USDC to PAYOUT_VAULT_ADDRESS after `bootstrap` prints it.");
  return wallets;
}

// ------------------------------------------------------------------ Hedera accounts

interface CreatedAccount {
  accountId: string;
  privateKey: string;
}

type HederaAccounts = Record<string, CreatedAccount>;

const HEDERA_FILE = ".domino/hedera-accounts.json";

/** HBAR given to each new account (testnet). Agents only pay for HCS messages (fractions of a cent). */
const FUNDING: Record<string, number> = { agent: 20, resolver: 20, grader: 20, trader: 100, cosigner: 10, vault: 50 };

export async function setupHedera(log: (m: string) => void = console.log) {
  const env = { ...(await readEnvFile()), ...process.env } as Record<string, string | undefined>;
  const opId = env.HEDERA_OPERATOR_ID;
  const opKey = env.HEDERA_OPERATOR_KEY;
  if (!opId || !opKey || !/^\d+\.\d+\.\d+$/.test(opId) || opKey.includes("...")) throw new Error("set HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY in .env first (portal.hedera.com, ECDSA testnet account)");
  const network = env.HEDERA_NETWORK ?? "testnet";
  if (network !== "testnet") throw new Error("setup:hedera only runs on testnet");
  const client = Client.forTestnet().setOperator(AccountId.fromString(opId), parsePrivateKey(opKey));

  const accounts = await readJson<HederaAccounts>(HEDERA_FILE, {});
  const save = () => writeSecret(HEDERA_FILE, accounts);

  const create = async (name: string, hbar: number, key?: PrivateKey) => {
    if (accounts[name]) return accounts[name]!;
    const k = key ?? PrivateKey.generateECDSA();
    const rx = await (
      await new AccountCreateTransaction().setKeyWithoutAlias(k.publicKey).setInitialBalance(new Hbar(hbar)).setAccountMemo(`domino:${name}`).execute(client)
    ).getReceipt(client);
    accounts[name] = { accountId: rx.accountId!.toString(), privateKey: k.toStringDer() };
    await save();
    log(`created ${name}: ${accounts[name]!.accountId} (${hbar} HBAR)`);
    return accounts[name]!;
  };

  for (const p of SPECIALISTS) await create(p.id, FUNDING.agent!);
  await create("resolver", FUNDING.resolver!);
  await create("grader", FUNDING.grader!);
  const trader = await create("trader", FUNDING.trader!);
  const cosigner = await create("cosigner", FUNDING.cosigner!);

  // Trader vault: key is a 2-of-2 KeyList (trader + co-signer), so large trades need both.
  if (!accounts.vault) {
    const keys = new KeyList([parsePrivateKey(trader.privateKey).publicKey, parsePrivateKey(cosigner.privateKey).publicKey], 2);
    const rx = await (
      await new AccountCreateTransaction().setKeyWithoutAlias(keys).setInitialBalance(new Hbar(FUNDING.vault!)).setAccountMemo("domino:trader-vault").execute(client)
    ).getReceipt(client);
    accounts.vault = { accountId: rx.accountId!.toString(), privateKey: "" };
    await save();
    log(`created trader vault (2-of-2 trader + co-signer): ${accounts.vault.accountId}`);
  }

  // Associate the trader and vault with testnet USDC so they can receive it from swaps.
  const associate = async (name: string, signers: string[]) => {
    const flag = `${name}:usdc`;
    if (accounts[flag]) return;
    const tx = await new TokenAssociateTransaction()
      .setAccountId(AccountId.fromString(accounts[name]!.accountId))
      .setTokenIds([TokenId.fromString(TESTNET_USDC)])
      .freezeWith(client);
    for (const s of signers) await tx.sign(parsePrivateKey(s));
    try {
      await (await tx.execute(client)).getReceipt(client);
    } catch (e) {
      if (!/TOKEN_ALREADY_ASSOCIATED/.test((e as Error).message)) throw e;
    }
    accounts[flag] = { accountId: TESTNET_USDC, privateKey: "" };
    await save();
    log(`associated ${name} with USDC ${TESTNET_USDC}`);
  };
  await associate("trader", [trader.privateKey]);
  await associate("vault", [trader.privateKey, cosigner.privateKey]);

  // .domino/agent-keys.json: specialists with their payout address from setup:wallets.
  const wallets = await readJson<Wallets>(WALLETS, {});
  const keysPath = env.DOMINO_AGENT_KEYS ?? ".domino/agent-keys.json";
  const agentKeys = await readJson<Record<string, { accountId: string; privateKey: string; payee: string; name?: string }>>(keysPath, {});
  for (const p of SPECIALISTS) {
    if (agentKeys[p.id]) continue;
    const payee = wallets[`payee:${p.id}`]?.address;
    if (!payee) throw new Error("run setup:wallets first (agents need a Base Sepolia payout address)");
    agentKeys[p.id] = { accountId: accounts[p.id]!.accountId, privateKey: accounts[p.id]!.privateKey, payee, name: p.name };
  }
  await writeSecret(keysPath, agentKeys);
  log(`wrote ${keysPath}`);

  const filled = await fillEnv({
    RESOLVER_ACCOUNT_ID: accounts.resolver!.accountId,
    RESOLVER_KEY: accounts.resolver!.privateKey,
    GRADER_ACCOUNT_ID: accounts.grader!.accountId,
    GRADER_KEY: accounts.grader!.privateKey,
    TRADER_ACCOUNT_ID: trader.accountId,
    TRADER_KEY: trader.privateKey,
    CO_SIGNER_ACCOUNT_ID: cosigner.accountId,
    CO_SIGNER_KEY: cosigner.privateKey,
    TRADER_VAULT_ID: accounts.vault.accountId,
  });
  log(`.env: set ${filled.length ? filled.join(", ") : "nothing (already set)"}`);
  client.close();
  log("\nNext: domino registry:create, put the topic in DOMINO_REGISTRY_TOPIC, then domino agents:register.");
  return accounts;
}
