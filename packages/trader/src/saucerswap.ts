import { Interface, getBytes } from "ethers";
import type { SaucerSwapMarket } from "./config.js";

/**
 * Direct SaucerSwap V2 integration (Uniswap-V3-style router and QuoterV2).
 *
 * Why not the SaucerSwap Agent Kit plugin: `saucer-swap-plugin@0.3.1` (saucerswaplabs) submits
 * every swap with `amountOutMinimum: 0` (its README says so under "Known limitations"), which no
 * production trader can accept. This module encodes the same router calls with a real
 * amountOutMinimum from a fresh QuoterV2 quote, and plugin.ts exposes it as an Agent Kit tool so
 * Agent Kit hooks and policies still run before anything is signed.
 *
 * Function signatures verified against SaucerSwap's V2 docs
 * (https://docs.saucerswap.finance/developers/v2/swap/swap-hbar-for-tokens.md,
 *  .../swap-tokens-for-hbar.md) and the router/quoter ABI shipped in saucer-swap-plugin@0.3.1:
 * - HBAR in:  multicall([exactInput(params), refundETH()]) with payable amount = amountIn (tinybar)
 * - HBAR out: multicall([exactInput(params with recipient = router), unwrapWHBAR(0, user)])
 * - path = tokenIn (20 bytes) | fee (3 bytes) | tokenOut (20 bytes), WHBAR token id for HBAR
 * - token input needs a router spender allowance on that token (HTS security model).
 */
export const SWAP_ROUTER_ABI = [
  "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function refundETH() payable",
  "function unwrapWHBAR(uint256 amountMinimum, address recipient) payable",
] as const;

export const QUOTER_V2_ABI = [
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
] as const;

const router = new Interface(SWAP_ROUTER_ABI);
const quoter = new Interface(QUOTER_V2_ABI);

/** Long-zero EVM address of a shard-0 realm-0 entity id ("0.0.5449" -> 0x...1549). */
export function longZero(entityId: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(entityId);
  if (!m) throw new Error(`not an entity id: ${entityId}`);
  if (m[1] !== "0" || m[2] !== "0") throw new Error(`only shard 0 / realm 0 ids are supported: ${entityId}`);
  return "0x" + BigInt(m[3]!).toString(16).padStart(40, "0");
}

/** Single-hop V2 path: tokenIn | fee (uint24) | tokenOut. */
export function encodePath(tokenInId: string, fee: number, tokenOutId: string): string {
  if (!Number.isInteger(fee) || fee <= 0 || fee >= 1 << 24) throw new Error(`bad fee tier ${fee}`);
  return "0x" + longZero(tokenInId).slice(2) + fee.toString(16).padStart(6, "0") + longZero(tokenOutId).slice(2);
}

export type Side = "buy" | "sell";

/** buy = USDC -> HBAR, sell = HBAR -> USDC. */
export function legs(side: Side, m: SaucerSwapMarket): { tokenIn: string; tokenOut: string; hbarIn: boolean; hbarOut: boolean } {
  return side === "buy"
    ? { tokenIn: m.usdcTokenId, tokenOut: m.whbarTokenId, hbarIn: false, hbarOut: true }
    : { tokenIn: m.whbarTokenId, tokenOut: m.usdcTokenId, hbarIn: true, hbarOut: false };
}

export interface SwapCall {
  /** Encoded router multicall. */
  data: Uint8Array;
  /** Tinybar to attach (HBAR input) or 0. */
  payableTinybar: bigint;
  tokenIn: string;
  tokenOut: string;
}

/** Encode the router multicall for an exact-input single-hop swap. */
export function encodeSwap(args: {
  market: SaucerSwapMarket;
  side: Side;
  amountIn: bigint;
  amountOutMin: bigint;
  /** Account receiving the output (the trader, or the vault for co-signed trades). */
  recipientId: string;
  deadlineSec: number;
}): SwapCall {
  const { market, side, amountIn, amountOutMin } = args;
  if (amountIn <= 0n) throw new Error("amountIn must be positive");
  if (amountOutMin <= 0n) throw new Error("amountOutMin must be positive (no unprotected swaps)");
  const l = legs(side, market);
  const recipient = longZero(args.recipientId);
  const params = {
    path: encodePath(l.tokenIn, market.poolFee, l.tokenOut),
    // For HBAR output the router must receive WHBAR so unwrapWHBAR can pay the user in HBAR.
    recipient: l.hbarOut ? longZero(market.routerId) : recipient,
    deadline: BigInt(args.deadlineSec),
    amountIn,
    amountOutMinimum: amountOutMin,
  };
  const calls = [
    router.encodeFunctionData("exactInput", [params]),
    l.hbarOut ? router.encodeFunctionData("unwrapWHBAR", [0n, recipient]) : router.encodeFunctionData("refundETH", []),
  ];
  return {
    data: getBytes(router.encodeFunctionData("multicall", [calls])),
    payableTinybar: l.hbarIn ? amountIn : 0n,
    tokenIn: l.tokenIn,
    tokenOut: l.tokenOut,
  };
}

/** Decode a router multicall (used by tests and to explain a scheduled transaction before co-signing). */
export function decodeSwap(data: Uint8Array | string): {
  path: string;
  recipient: string;
  deadline: bigint;
  amountIn: bigint;
  amountOutMinimum: bigint;
  tail: "refundETH" | "unwrapWHBAR";
  unwrapRecipient?: string;
} {
  const [calls] = router.decodeFunctionData("multicall", data) as unknown as [string[]];
  const first = router.parseTransaction({ data: calls[0]! });
  const second = router.parseTransaction({ data: calls[1]! });
  if (first?.name !== "exactInput" || !second) throw new Error("not an exactInput multicall");
  const p = first.args[0] as { path: string; recipient: string; deadline: bigint; amountIn: bigint; amountOutMinimum: bigint };
  return {
    path: p.path,
    recipient: p.recipient,
    deadline: p.deadline,
    amountIn: p.amountIn,
    amountOutMinimum: p.amountOutMinimum,
    tail: second.name as "refundETH" | "unwrapWHBAR",
    unwrapRecipient: second.name === "unwrapWHBAR" ? (second.args[1] as string) : undefined,
  };
}

/** amountOutMin = quote * (1 - slippage). */
export function minOut(quoted: bigint, slippageBps: number): bigint {
  if (quoted <= 0n) return 0n;
  return (quoted * BigInt(10_000 - slippageBps)) / 10_000n;
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text?(): Promise<string> }>;

export interface Quoter {
  /** Exact-input quote in base units of tokenOut. */
  quote(tokenInId: string, tokenOutId: string, amountIn: bigint): Promise<bigint>;
}

/**
 * QuoterV2 via the mirror node's EVM simulation endpoint (POST /api/v1/contracts/call).
 * Read-only: nothing is signed or submitted.
 */
export class MirrorQuoter implements Quoter {
  constructor(
    private readonly market: SaucerSwapMarket,
    private readonly mirrorUrl: string,
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
  ) {}

  async quote(tokenInId: string, tokenOutId: string, amountIn: bigint): Promise<bigint> {
    if (amountIn <= 0n) throw new Error("amountIn must be positive");
    const data = quoter.encodeFunctionData("quoteExactInputSingle", [
      { tokenIn: longZero(tokenInId), tokenOut: longZero(tokenOutId), amountIn, fee: this.market.poolFee, sqrtPriceLimitX96: 0n },
    ]);
    const res = await this.fetchImpl(`${this.mirrorUrl}/api/v1/contracts/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data, to: longZero(this.market.quoterId), estimate: false, block: "latest" }),
    });
    const body = (await res.json()) as { result?: string; _status?: { messages?: { message?: string }[] } };
    if (!res.ok || !body.result) {
      throw new Error(`quote failed: HTTP ${res.status} ${body._status?.messages?.[0]?.message ?? ""}`.trim());
    }
    const out = quoter.decodeFunctionResult("quoteExactInputSingle", body.result);
    return out[0] as bigint;
  }
}

/** Encode a QuoterV2 response (for tests and fakes). */
export function encodeQuoteResult(amountOut: bigint): string {
  return quoter.encodeFunctionResult("quoteExactInputSingle", [amountOut, 0n, 0, 0n]);
}

/** HBAR price in USDC from a pool quote of `hbar` HBAR. */
export async function hbarPriceUsd(q: Quoter, m: SaucerSwapMarket, hbar = 1): Promise<number> {
  const tinybar = BigInt(Math.round(hbar * 1e8));
  const out = await q.quote(m.whbarTokenId, m.usdcTokenId, tinybar);
  return Number(out) / 10 ** m.usdcDecimals / hbar;
}

/** Router spender allowance on a token, from the mirror node. */
export async function tokenAllowance(
  mirrorUrl: string,
  ownerId: string,
  tokenId: string,
  spenderId: string,
  fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
): Promise<bigint> {
  const res = await fetchImpl(`${mirrorUrl}/api/v1/accounts/${ownerId}/allowances/tokens?spender.id=${spenderId}&token.id=${tokenId}`);
  if (!res.ok) throw new Error(`allowance lookup failed: HTTP ${res.status}`);
  const body = (await res.json()) as { allowances?: { token_id: string; spender: string; amount: number | string }[] };
  const a = body.allowances?.find((x) => x.token_id === tokenId && x.spender === spenderId);
  return a ? BigInt(a.amount) : 0n;
}

/** Status of a schedule from the mirror node. */
export async function scheduleStatus(
  mirrorUrl: string,
  scheduleId: string,
  fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
): Promise<{ executed: boolean; deleted: boolean; expired: boolean; signatures: number; expirationTime: string | null }> {
  const res = await fetchImpl(`${mirrorUrl}/api/v1/schedules/${scheduleId}`);
  if (!res.ok) throw new Error(`schedule lookup failed: HTTP ${res.status}`);
  const s = (await res.json()) as { executed_timestamp: string | null; deleted: boolean; expiration_time: string | null; signatures?: unknown[] };
  const expSec = s.expiration_time ? Number(s.expiration_time.split(".")[0]) : null;
  return {
    executed: s.executed_timestamp !== null,
    deleted: s.deleted,
    expired: s.executed_timestamp === null && expSec !== null && expSec * 1000 < Date.now(),
    signatures: s.signatures?.length ?? 0,
    expirationTime: s.expiration_time,
  };
}
