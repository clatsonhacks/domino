import { z } from "zod";
import { getAddress, isAddress, type Address, type Hex } from "viem";

/** Circle's USDC on Base Sepolia (6 decimals). Verified on-chain: symbol USDC, decimals 6. */
export const BASE_SEPOLIA_USDC: Address = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const BASE_SEPOLIA_CHAIN_ID = 84532;
export const BASE_SEPOLIA_EXPLORER = "https://sepolia.basescan.org";

/** `BasicAccount` enforces a timelock of 1 to 90 days (MIN_TIME_LOCK_PERIOD / MAX_TIME_LOCK_PERIOD). */
export const MIN_TIMELOCK_SEC = 86_400;
export const MAX_TIMELOCK_SEC = 90 * 86_400;

const privateKey = z
  .string()
  .regex(/^(0x)?[0-9a-fA-F]{64}$/, "expected a 32-byte hex private key")
  .transform((k) => (k.startsWith("0x") ? k : `0x${k}`) as Hex);

const address = z
  .string()
  .refine((a) => isAddress(a, { strict: false }), "expected a 0x address")
  .transform((a) => getAddress(a));

const optionalAddress = z.preprocess((v) => (v === "" ? undefined : v), address.optional());
const optionalKey = z.preprocess((v) => (v === "" ? undefined : v), privateKey.optional());
const units = z.string().regex(/^\d+$/, "expected an integer amount in token base units");

const addressList = z.preprocess(
  (v) =>
    typeof v === "string"
      ? v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : v,
  z.array(address).default([]),
);

export const TreasuryEnv = z.object({
  BASE_SEPOLIA_RPC_URL: z.string().url().default("https://sepolia.base.org"),
  /** Hot key. Holds the Account's BROADCASTER role and the custom PAYOUT_REQUESTER role. Never an agent. */
  SETTLER_PRIVATE_KEY: privateKey,
  /** Hot key. Holds only the custom PAYOUT_APPROVER role: approve after the timelock, or cancel. */
  APPROVER_PRIVATE_KEY: privateKey,
  /** Cold key. Mints and owns the Account; signs governance (role/guard config, payee registry). Bootstrap/governance only. */
  OWNER_PRIVATE_KEY: optionalKey,
  /** Cold address for the Account's RECOVERY role. Required to mint the Account. */
  RECOVERY_ADDRESS: optionalAddress,
  BLOX_ACCOUNT_ADDRESS: optionalAddress,
  /** Index for the deterministic mint (`cloneBloxDeterministic`); the address binds owner + index. */
  BLOX_ACCOUNT_INDEX: z.coerce.bigint().default(0n),
  PAYOUT_VAULT_ADDRESS: optionalAddress,
  USDC_ADDRESS: address.default(BASE_SEPOLIA_USDC),
  /** Account timelock for every delayed request (payouts included). BasicAccount: 1 to 90 days. */
  TIMELOCK_SEC: z.coerce.number().int().min(MIN_TIMELOCK_SEC).max(MAX_TIMELOCK_SEC).default(MIN_TIMELOCK_SEC),
  PER_PAYOUT_CAP_UNITS: units.default("50000000"),
  EPOCH_CAP_UNITS: units.default("200000000"),
  EPOCH_LENGTH_SEC: z.coerce.number().int().positive().default(86_400),
  /** Agent payee addresses to register in the vault during bootstrap (comma separated). */
  PAYEES: addressList,
  /** Gas cap for the vault call inside an approved request (TxParams.gasLimit). */
  PAYOUT_INNER_GAS: z.coerce.bigint().default(300_000n),
  /** Explicit gas for approveTimeLockExecution. Never estimated: a swallowed inner failure makes estimates too low. */
  APPROVE_GAS: z.coerce.bigint().default(900_000n),
  /** Local idempotency/state file for the relayer. */
  TREASURY_STATE_FILE: z.string().default(".domino/treasury-state.json"),
  /** Forge artifact used by bootstrap to deploy PayoutVault (run `forge build` in contracts/ first). */
  PAYOUT_VAULT_ARTIFACT: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  /** First block to scan for Account events (TxExecutionResult). Speeds up reason lookups for records approved elsewhere. */
  TREASURY_START_BLOCK: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.bigint().optional()),
});

export type TreasuryEnv = z.infer<typeof TreasuryEnv>;

export function loadTreasuryEnv(raw: NodeJS.ProcessEnv = process.env): TreasuryEnv {
  const parsed = TreasuryEnv.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid treasury configuration:\n${lines.join("\n")}`);
  }
  const env = parsed.data;
  if (env.TIMELOCK_SEC < MIN_TIMELOCK_SEC) throw new Error("TIMELOCK_SEC below BasicAccount minimum (1 day)");
  if (BigInt(env.PER_PAYOUT_CAP_UNITS) > BigInt(env.EPOCH_CAP_UNITS)) {
    throw new Error("PER_PAYOUT_CAP_UNITS must not exceed EPOCH_CAP_UNITS");
  }
  return env;
}

export function requireAddress(value: Address | undefined, name: string): Address {
  if (!value) throw new Error(`${name} is not set. Run \`bootstrap\` first and copy the printed value into .env.`);
  return value;
}

export function explorerTx(hash: string): string {
  return `${BASE_SEPOLIA_EXPLORER}/tx/${hash}`;
}

export function explorerAddress(addr: string): string {
  return `${BASE_SEPOLIA_EXPLORER}/address/${addr}`;
}
