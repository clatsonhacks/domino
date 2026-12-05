import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import type { Address, Hex } from "viem";

/**
 * Agent accounts: one Hedera EVM account per user that the Domino agent trades from on the user's
 * behalf, inside hard limits the user sets. The user authenticates with an API key (shown once,
 * stored only as a hash); their public id is a prefix of that hash, so nothing personal is posted.
 */

export interface Limits {
  /** Max HBAR per trade, in tinybars (1 HBAR = 1e8). */
  perTradeUnits: string;
  /** Max HBAR spent per UTC day, in tinybars. */
  dailyUnits: string;
  /** If set, the agent may only trade these markets. */
  allowedMarkets?: string[];
  /** Market launches per UTC day (each registers a chain on HCS, paid by the operator). */
  launchesPerDay: number;
  /** Kill switch: no writes at all while set. */
  killed: boolean;
}

export interface Rule {
  id: string;
  market: string;
  /** Event bitmap (states) as a decimal string, plus the readable form. */
  mask: string;
  event: Record<string, boolean>;
  kind: "stop_loss" | "take_profit";
  /** Trigger probability 0..1. */
  price: number;
  /** Shares to sell when it fires (base units). */
  shares: string;
  createdAt: string;
  firedAt?: string;
  result?: string;
}

export interface AgentAccount {
  userId: string;
  apiKeyHash: string;
  label?: string;
  network: "hedera-testnet";
  address: Address;
  privateKey: Hex;
  limits: Limits;
  usage: { day: string; spentUnits: string; launches: number };
  rules: Rule[];
  createdAt: string;
  /** "tinybar" once amounts are HBAR base units (8 decimals); older accounts used 6-decimal HBAR. */
  unit?: "tinybar";
}

/** Accounts from the HBAR era stored 6-decimal amounts: scale them to tinybars once. */
function migrate(a: AgentAccount): AgentAccount {
  if (a.unit === "tinybar") return a;
  const x100 = (v: string) => (BigInt(v) * 100n).toString();
  a.limits.perTradeUnits = x100(a.limits.perTradeUnits);
  a.limits.dailyUnits = x100(a.limits.dailyUnits);
  a.usage.spentUnits = x100(a.usage.spentUnits);
  for (const r of a.rules) r.shares = x100(r.shares);
  a.unit = "tinybar";
  return a;
}

export const DEFAULT_LIMITS: Limits = {
  perTradeUnits: "1000000000", // 10 HBAR
  dailyUnits: "5000000000", // 50 HBAR
  launchesPerDay: 2,
  killed: false,
};

export const hashKey = (apiKey: string) => createHash("sha256").update(apiKey).digest("hex");
export const today = (now = new Date()) => now.toISOString().slice(0, 10);

export class AccountStore {
  private readonly file: string;
  constructor(dataDir: string) {
    this.file = join(dataDir, "agent-accounts.json");
  }

  private async all(): Promise<Record<string, AgentAccount>> {
    try {
      const all = JSON.parse(await readFile(this.file, "utf8")) as Record<string, AgentAccount>;
      for (const a of Object.values(all)) migrate(a);
      return all;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw e;
    }
  }

  private async write(all: Record<string, AgentAccount>): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    await rename(tmp, this.file);
  }

  /** New account and API key. The key is returned once and never stored in clear. */
  async create(label?: string, limits: Partial<Limits> = {}): Promise<{ account: AgentAccount; apiKey: string }> {
    const apiKey = `dmn_${randomBytes(24).toString("hex")}`;
    const apiKeyHash = hashKey(apiKey);
    const privateKey = generatePrivateKey();
    const account: AgentAccount = {
      userId: apiKeyHash.slice(0, 16),
      apiKeyHash,
      label,
      network: "hedera-testnet",
      address: privateKeyToAddress(privateKey),
      privateKey,
      limits: { ...DEFAULT_LIMITS, ...limits },
      usage: { day: today(), spentUnits: "0", launches: 0 },
      rules: [],
      createdAt: new Date().toISOString(),
      unit: "tinybar",
    };
    const all = await this.all();
    all[account.userId] = account;
    await this.write(all);
    return { account, apiKey };
  }

  /** Accounts created on a UTC day (to cap how much HBAR the operator gives away). */
  async createdOn(day = today()): Promise<number> {
    return Object.values(await this.all()).filter((a) => a.createdAt.slice(0, 10) === day).length;
  }

  async byApiKey(apiKey: string): Promise<AgentAccount | undefined> {
    const h = hashKey(apiKey);
    return Object.values(await this.all()).find((a) => a.apiKeyHash === h);
  }

  async get(userId: string): Promise<AgentAccount | undefined> {
    return (await this.all())[userId];
  }

  async list(): Promise<AgentAccount[]> {
    return Object.values(await this.all());
  }

  async save(account: AgentAccount): Promise<void> {
    const all = await this.all();
    all[account.userId] = account;
    await this.write(all);
  }
}

/** Why a write is refused, or undefined when it is allowed. Rolls the daily counters over first. */
export function checkTrade(account: AgentAccount, market: string, costUnits: bigint, now = new Date()): string | undefined {
  rollDay(account, now);
  const l = account.limits;
  if (l.killed) return "the kill switch is on for this account";
  if (l.allowedMarkets && !l.allowedMarkets.map((m) => m.toLowerCase()).includes(market.toLowerCase()))
    return "this market is not on the account's allowed list";
  if (costUnits > BigInt(l.perTradeUnits)) return `cost ${fmt(costUnits)} HBAR is over the per-trade limit of ${fmt(BigInt(l.perTradeUnits))}`;
  const after = BigInt(account.usage.spentUnits) + costUnits;
  if (after > BigInt(l.dailyUnits))
    return `this would bring today's spending to ${fmt(after)} HBAR, over the daily limit of ${fmt(BigInt(l.dailyUnits))}`;
  return undefined;
}

export function recordSpend(account: AgentAccount, units: bigint, now = new Date()): void {
  rollDay(account, now);
  account.usage.spentUnits = (BigInt(account.usage.spentUnits) + units).toString();
}

export function checkLaunch(account: AgentAccount, now = new Date()): string | undefined {
  rollDay(account, now);
  if (account.limits.killed) return "the kill switch is on for this account";
  if (account.usage.launches >= account.limits.launchesPerDay) return `already launched ${account.usage.launches} market(s) today (limit ${account.limits.launchesPerDay})`;
  return undefined;
}

function rollDay(account: AgentAccount, now: Date): void {
  const d = today(now);
  if (account.usage.day !== d) account.usage = { day: d, spentUnits: "0", launches: 0 };
}

/** Tinybars as HBAR, 2 decimals. */
export const fmt = (units: bigint) => (Number(units) / 1e8).toFixed(2);
