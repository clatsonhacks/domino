import { readFile } from "node:fs/promises";
import { z } from "zod";

const Env = z.object({
  HEDERA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  HEDERA_MIRROR_URL: z.string().url().default("https://testnet.mirrornode.hedera.com"),
  /** Registrar account: creates topics and registers chains. Also baseline/resolver/grader unless overridden. */
  HEDERA_OPERATOR_ID: z.string().regex(/^\d+\.\d+\.\d+$/),
  HEDERA_OPERATOR_KEY: z.string().min(1),
  RESOLVER_ACCOUNT_ID: z.string().optional(),
  RESOLVER_KEY: z.string().optional(),
  GRADER_ACCOUNT_ID: z.string().optional(),
  GRADER_KEY: z.string().optional(),
  /** Topic where agents self-register their identity; created by `domino registry:create`. */
  DOMINO_REGISTRY_TOPIC: z.string().optional(),
  DOMINO_DATA_DIR: z.string().default(".domino"),
  /** JSON file of agent accounts and keys (never committed). */
  DOMINO_AGENT_KEYS: z.string().default(".domino/agent-keys.json"),
  PYTH_HERMES_URL: z.string().url().default("https://hermes.pyth.network"),
  PYTH_API_KEY: z.string().optional(),
  /** Pyth Pro access token for the hosted MCP server (works on the free plan; prices delayed 15 min). Used instead of Hermes when set. */
  PYTH_PRO_ACCESS_TOKEN: z.string().optional(),
  PYTH_MCP_URL: z.string().url().optional(),
  /** JSON map of Hermes feed id -> MCP symbol, when a default symbol name does not resolve. */
  PYTH_MCP_SYMBOLS: z.string().optional(),
  /** Seconds to wait after a window closes before resolving price nodes (default 960 with MCP, else 0). */
  PYTH_DELAY_SEC: z.coerce.number().int().min(0).optional(),
  KALSHI_API_URL: z.string().url().default("https://api.elections.kalshi.com/trade-api/v2"),
  BLS_API_KEY: z.string().optional(),
  /** Reward pool per graded chain, in token base units (USDC has 6 decimals). */
  CHAIN_REWARD_UNITS: z.string().regex(/^\d+$/).default("20000000"),
  /** Trading agent's Hedera account (registered on the registry so its trade messages are attributable). */
  TRADER_ACCOUNT_ID: z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
  TRADER_KEY: z.string().optional(),
  /** Forecasting LLM: "groq" or "claude". Default: groq when GROQ_API_KEY is set, else claude. */
  DOMINO_LLM: z.enum(["groq", "claude"]).optional(),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().optional(),
  /** "off" stops the daemon from queuing hourly BTC chains (saves LLM quota and Pyth calls). */
  DOMINO_HOURLY: z.enum(["on", "off"]).optional(),
  /** Second leg of the hourly BTC chain the daemon keeps queued: HBAR needs a Pyth plan that includes it. */
  HOURLY_FOLLOWER: z.enum(["HBAR", "ETH", "SOL"]).optional(),
  /** Links an agent must be graded on before it is paid (default 8). */
  REWARD_MIN_LINKS: z.coerce.number().int().min(0).optional(),
  /** Shrinkage prior, in links, on cumulative skill (default 12). */
  REWARD_PRIOR_LINKS: z.coerce.number().min(0).optional(),
  /** Forecast this many minutes before a chain's commit deadline. */
  FORECAST_LEAD_MIN: z.coerce.number().positive().default(60),
  /** Skip web research in agent rounds (cheaper, faster). */
  DOMINO_SKIP_RESEARCH: z.enum(["0", "1"]).default("0"),
  API_PORT: z.coerce.number().int().positive().default(8787),
});
export type Env = z.infer<typeof Env>;

export interface Signer {
  accountId: string;
  privateKey: string;
}

const AgentKey = z.object({
  accountId: z.string().regex(/^\d+\.\d+\.\d+$/),
  privateKey: z.string().min(1),
  /** EVM payee address on Base Sepolia. */
  payee: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  name: z.string().optional(),
  model: z.string().optional(),
});
export const AgentKeys = z.record(z.string(), AgentKey);
export type AgentKeys = z.infer<typeof AgentKeys>;

export interface Config {
  env: Env;
  operator: Signer;
  resolver: Signer;
  grader: Signer;
  agents: AgentKeys;
  /** Trading agent signer, when configured. */
  trader?: Signer;
}

export async function loadConfig(raw: NodeJS.ProcessEnv = process.env): Promise<Config> {
  const env = Env.parse(raw);
  const operator = { accountId: env.HEDERA_OPERATOR_ID, privateKey: env.HEDERA_OPERATOR_KEY };
  const pick = (id?: string, key?: string): Signer => (id && key ? { accountId: id, privateKey: key } : operator);
  let agents: AgentKeys = {};
  try {
    agents = AgentKeys.parse(JSON.parse(await readFile(env.DOMINO_AGENT_KEYS, "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return {
    env,
    operator,
    resolver: pick(env.RESOLVER_ACCOUNT_ID, env.RESOLVER_KEY),
    grader: pick(env.GRADER_ACCOUNT_ID, env.GRADER_KEY),
    agents,
    trader: env.TRADER_ACCOUNT_ID && env.TRADER_KEY ? { accountId: env.TRADER_ACCOUNT_ID, privateKey: env.TRADER_KEY } : undefined,
  };
}
