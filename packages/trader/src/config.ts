import { existsSync } from "node:fs";
import { z } from "zod";

/**
 * Risk limits. Every limit is enforced twice: once in the pure decision policy (policy.ts) and
 * again by the Agent Kit policy hook (guard.ts) immediately before a transaction is built, so a
 * bug in one layer cannot move money past the other.
 *
 * All USD amounts are in the quote token (USDC) of the SaucerSwap pool the trader uses.
 */
export const RiskLimits = z
  .object({
    /** Capital the trader is allowed to put at risk. Kelly sizing is a fraction of this. */
    bankrollUsd: z.number().positive(),
    /** Largest single trade. */
    maxNotionalPerTradeUsd: z.number().positive(),
    /** Largest absolute HBAR exposure (long or short of neutral), in USD. */
    maxPositionUsd: z.number().positive(),
    /** Minimum |P(consensus) - P(baseline)| on the target node before taking risk. */
    minEdge: z.number().min(0).max(1).default(0.05),
    /** Maximum agent disagreement (std dev of probabilities) on any parameter the target still depends on. */
    maxDisagreement: z.number().min(0).max(0.5).default(0.15),
    /** No new risk this close (seconds) to the target node's window start. */
    minTimeBeforeWindowSec: z.number().int().min(0).default(900),
    /** Upstream node counts as unresolvable this long (seconds) after its window ended with no resolution. */
    unresolvedGraceSec: z.number().int().min(0).default(1800),
    /** Once today's P&L (realised + mark-to-market) is at or below minus this, only risk-reducing trades. */
    dailyLossLimitUsd: z.number().positive(),
    /** Stops every transaction (including exits). */
    killSwitch: z.boolean().default(false),
    /** Fraction of full Kelly to bet (0.25 = quarter Kelly). */
    kellyFraction: z.number().gt(0).max(1).default(0.25),
    /** Hard cap on the bet as a fraction of bankroll, whatever Kelly says. */
    maxKellyBet: z.number().gt(0).max(1).default(0.2),
    /** Ignore position changes smaller than this. */
    minTradeUsd: z.number().min(0).default(1),
    /** Trades above this notional are scheduled and need a second (co-signer) signature. */
    coSignThresholdUsd: z.number().positive(),
    /** Slippage used to set amountOutMin from a fresh quote. */
    slippageBps: z.number().int().min(1).max(1000).default(50),
    /** Guard rejects any swap whose amountOutMin implies more slippage than this. */
    maxSlippageBps: z.number().int().min(1).max(2000).default(100),
  })
  .superRefine((l, ctx) => {
    if (l.slippageBps > l.maxSlippageBps) {
      ctx.addIssue({ code: "custom", message: "slippageBps must not exceed maxSlippageBps" });
    }
    if (l.maxNotionalPerTradeUsd > 2 * l.maxPositionUsd) {
      ctx.addIssue({ code: "custom", message: "maxNotionalPerTradeUsd must not exceed 2 * maxPositionUsd" });
    }
  });
export type RiskLimits = z.infer<typeof RiskLimits>;
export type RiskLimitsInput = z.input<typeof RiskLimits>;

/**
 * Which chain nodes are tradable, keyed by the node's Pyth symbol.
 * Only HBAR exposure (HBAR vs USDC on SaucerSwap) is tradable. A direct HBAR node maps one-to-one;
 * BTC is a proxy whose move is translated with `beta` (HBAR has historically moved with BTC).
 * Every other node (yields, DXY, CPI, Kalshi odds) is informational: it moves probabilities of
 * tradable nodes through the chain but is never traded itself.
 */
export const InstrumentSpec = z.object({
  /** Sensitivity of HBAR to this node's asset. 1 for HBAR itself. */
  beta: z.number().refine((b) => b !== 0, "beta must be non-zero"),
  /** Direct instruments are preferred over proxies when both are actionable. */
  direct: z.boolean(),
});
export const InstrumentMap = z.record(z.string(), InstrumentSpec);
export type InstrumentSpec = z.infer<typeof InstrumentSpec>;
export type InstrumentMap = z.infer<typeof InstrumentMap>;

export const DEFAULT_INSTRUMENTS: InstrumentMap = {
  "Crypto.HBAR/USD": { beta: 1, direct: true },
  "Crypto.BTC/USD": { beta: 0.6, direct: false },
};

/** SaucerSwap V2 deployment and pool the trader uses. */
export interface SaucerSwapMarket {
  network: "testnet" | "mainnet";
  /** SaucerSwapV2SwapRouter contract id. */
  routerId: string;
  /** SaucerSwapV2QuoterV2 contract id. */
  quoterId: string;
  /** WHBAR *token* id (not the WHBAR contract, which is one lower). */
  whbarTokenId: string;
  usdcTokenId: string;
  usdcDecimals: number;
  /** Pool fee tier in hundredths of a bip (3000 = 0.30%). */
  poolFee: number;
  /** Gas limit for the router multicall. Hedera charges at least 80% of the limit. */
  swapGas: number;
}

/**
 * Verified 2026-12-05:
 * - router / quoter / WHBAR: https://docs.saucerswap.finance/developerx/contract-deployments
 *   (testnet SaucerSwapV2SwapRouter 0.0.1414040, SaucerSwapV2QuoterV2 0.0.1390002, WHBAR token 0.0.15058)
 * - USDC 0.0.5449 and the 0.30% WHBAR/USDC pool (pool id 91, contract 0.0.9283328):
 *   GET https://test-api.saucerswap.finance/v2/pools; token metadata from the testnet mirror node.
 *   The other testnet USDC (0.0.429274) only has a tiny 0.15% pool.
 * - Live quotes from QuoterV2 via the mirror node /contracts/call succeed for this pair and fee.
 */
export const SAUCERSWAP_TESTNET: SaucerSwapMarket = {
  network: "testnet",
  routerId: "0.0.1414040",
  quoterId: "0.0.1390002",
  whbarTokenId: "0.0.15058",
  usdcTokenId: "0.0.5449",
  usdcDecimals: 6,
  poolFee: 3000,
  swapGas: 1_200_000,
};

/**
 * Mainnet router / quoter / WHBAR from the same SaucerSwap deployment page. USDC 0.0.456858 is
 * Circle's native USDC. The pool fee is NOT verified here: set SAUCERSWAP_POOL_FEE explicitly
 * after checking https://api.saucerswap.finance/v2/pools before trading mainnet.
 */
export const SAUCERSWAP_MAINNET: SaucerSwapMarket = {
  network: "mainnet",
  routerId: "0.0.3949434",
  quoterId: "0.0.3949424",
  whbarTokenId: "0.0.1456986",
  usdcTokenId: "0.0.456858",
  usdcDecimals: 6,
  poolFee: 1500,
  swapGas: 1_200_000,
};

const entityId = z.string().regex(/^\d+\.\d+\.\d+$/);
const flag = z.enum(["0", "1", "true", "false"]).transform((v) => v === "1" || v === "true");

export const TraderEnv = z.object({
  HEDERA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  HEDERA_MIRROR_URL: z.string().url().optional(),
  /** Hot trading account: signs immediate trades, schedule creations and HCS decision messages. */
  TRADER_ACCOUNT_ID: entityId,
  /** DER-encoded private key of the trading account (same format as HEDERA_OPERATOR_KEY). */
  TRADER_KEY: z.string().min(1),
  /** Account whose key is a 2-of-2 KeyList (trader + co-signer). Large trades are scheduled from it. */
  TRADER_VAULT_ID: entityId.optional(),
  /** Co-signer (human / risk desk). Only the `cosign` command reads these. */
  CO_SIGNER_ACCOUNT_ID: entityId.optional(),
  CO_SIGNER_KEY: z.string().optional(),
  /** Resolver account; only its resolutions count when rebuilding the ledger. */
  RESOLVER_ACCOUNT_ID: entityId.optional(),
  HEDERA_OPERATOR_ID: entityId.optional(),

  SAUCERSWAP_ROUTER_ID: entityId.optional(),
  SAUCERSWAP_QUOTER_ID: entityId.optional(),
  WHBAR_TOKEN_ID: entityId.optional(),
  USDC_TOKEN_ID: entityId.optional(),
  USDC_DECIMALS: z.coerce.number().int().min(0).max(18).optional(),
  SAUCERSWAP_POOL_FEE: z.coerce.number().int().positive().optional(),
  SWAP_GAS: z.coerce.number().int().positive().optional(),

  TRADER_BANKROLL_USD: z.coerce.number().positive().default(500),
  TRADER_MAX_NOTIONAL_USD: z.coerce.number().positive().default(100),
  TRADER_MAX_POSITION_USD: z.coerce.number().positive().default(200),
  TRADER_MIN_EDGE: z.coerce.number().min(0).max(1).default(0.05),
  TRADER_MAX_DISAGREEMENT: z.coerce.number().min(0).max(0.5).default(0.15),
  TRADER_MIN_LEAD_SEC: z.coerce.number().int().min(0).default(900),
  TRADER_UNRESOLVED_GRACE_SEC: z.coerce.number().int().min(0).default(1800),
  TRADER_DAILY_LOSS_USD: z.coerce.number().positive().default(50),
  TRADER_KELLY_FRACTION: z.coerce.number().gt(0).max(1).default(0.25),
  TRADER_MAX_KELLY_BET: z.coerce.number().gt(0).max(1).default(0.2),
  TRADER_MIN_TRADE_USD: z.coerce.number().min(0).default(1),
  TRADER_COSIGN_THRESHOLD_USD: z.coerce.number().positive().default(50),
  TRADER_SLIPPAGE_BPS: z.coerce.number().int().min(1).max(1000).default(50),
  TRADER_MAX_SLIPPAGE_BPS: z.coerce.number().int().min(1).max(2000).default(100),
  /** "1" stops all trading. The kill-switch file below does the same and is re-read on every check. */
  TRADER_KILL_SWITCH: flag.default(false),
  TRADER_KILL_SWITCH_FILE: z.string().default(".domino/trader.kill"),
  TRADER_STATE_FILE: z.string().default(".domino/trader-state.json"),
  /** Seconds a scheduled (co-signed) trade stays open before it expires. */
  TRADER_SCHEDULE_EXPIRY_SEC: z.coerce.number().int().min(60).max(5_356_800).default(900),
  /** Seconds before an immediate swap's router deadline. */
  TRADER_SWAP_DEADLINE_SEC: z.coerce.number().int().min(10).max(3600).default(120),
  TRADER_DRY_RUN: flag.default(true),
});
export type TraderEnv = z.infer<typeof TraderEnv>;

export function limitsFromEnv(env: TraderEnv): RiskLimits {
  return RiskLimits.parse({
    bankrollUsd: env.TRADER_BANKROLL_USD,
    maxNotionalPerTradeUsd: env.TRADER_MAX_NOTIONAL_USD,
    maxPositionUsd: env.TRADER_MAX_POSITION_USD,
    minEdge: env.TRADER_MIN_EDGE,
    maxDisagreement: env.TRADER_MAX_DISAGREEMENT,
    minTimeBeforeWindowSec: env.TRADER_MIN_LEAD_SEC,
    unresolvedGraceSec: env.TRADER_UNRESOLVED_GRACE_SEC,
    dailyLossLimitUsd: env.TRADER_DAILY_LOSS_USD,
    killSwitch: env.TRADER_KILL_SWITCH,
    kellyFraction: env.TRADER_KELLY_FRACTION,
    maxKellyBet: env.TRADER_MAX_KELLY_BET,
    minTradeUsd: env.TRADER_MIN_TRADE_USD,
    coSignThresholdUsd: env.TRADER_COSIGN_THRESHOLD_USD,
    slippageBps: env.TRADER_SLIPPAGE_BPS,
    maxSlippageBps: env.TRADER_MAX_SLIPPAGE_BPS,
  });
}

export function marketFromEnv(env: TraderEnv): SaucerSwapMarket {
  const base = env.HEDERA_NETWORK === "mainnet" ? SAUCERSWAP_MAINNET : SAUCERSWAP_TESTNET;
  return {
    ...base,
    routerId: env.SAUCERSWAP_ROUTER_ID ?? base.routerId,
    quoterId: env.SAUCERSWAP_QUOTER_ID ?? base.quoterId,
    whbarTokenId: env.WHBAR_TOKEN_ID ?? base.whbarTokenId,
    usdcTokenId: env.USDC_TOKEN_ID ?? base.usdcTokenId,
    usdcDecimals: env.USDC_DECIMALS ?? base.usdcDecimals,
    poolFee: env.SAUCERSWAP_POOL_FEE ?? base.poolFee,
    swapGas: env.SWAP_GAS ?? base.swapGas,
  };
}

export function mirrorUrl(env: Pick<TraderEnv, "HEDERA_NETWORK" | "HEDERA_MIRROR_URL">): string {
  return (
    env.HEDERA_MIRROR_URL ??
    (env.HEDERA_NETWORK === "mainnet" ? "https://mainnet-public.mirrornode.hedera.com" : "https://testnet.mirrornode.hedera.com")
  ).replace(/\/$/, "");
}

/** Kill switch is on if the env flag is set or the kill file exists. Re-read on every call. */
export function killSwitchOn(env: Pick<TraderEnv, "TRADER_KILL_SWITCH" | "TRADER_KILL_SWITCH_FILE">, fileExists = existsSync): boolean {
  return env.TRADER_KILL_SWITCH || fileExists(env.TRADER_KILL_SWITCH_FILE);
}

export function hashscanUrl(network: "testnet" | "mainnet", kind: "transaction" | "topic" | "schedule" | "account" | "token" | "contract", id: string): string {
  return `https://hashscan.io/${network}/${kind}/${id}`;
}
