import { describe, expect, it } from "vitest";
import { SAUCERSWAP_TESTNET } from "../src/config.js";
import {
  decodeSwap,
  encodePath,
  encodeQuoteResult,
  encodeSwap,
  hbarPriceUsd,
  longZero,
  minOut,
  MirrorQuoter,
  scheduleStatus,
  tokenAllowance,
  type FetchLike,
} from "../src/saucerswap.js";

const M = SAUCERSWAP_TESTNET;

describe("encoding", () => {
  it("long-zero addresses", () => {
    expect(longZero("0.0.15058")).toBe("0x0000000000000000000000000000000000003ad2");
    expect(longZero("0.0.1414040")).toBe("0x0000000000000000000000000000000000159398");
    expect(longZero("0.0.1390002")).toBe("0x00000000000000000000000000000000001535b2");
    expect(() => longZero("1.0.5")).toThrow(/shard 0/);
    expect(() => longZero("abc")).toThrow();
  });

  it("encodes a single-hop path tokenIn|fee|tokenOut", () => {
    const p = encodePath("0.0.15058", 3000, "0.0.5449");
    expect(p).toBe("0x" + "0000000000000000000000000000000000003ad2" + "000bb8" + "0000000000000000000000000000000000001549");
    expect(() => encodePath("0.0.1", 0, "0.0.2")).toThrow();
  });

  it("HBAR in: exactInput to the trader + refundETH, payable amount = amountIn", () => {
    const c = encodeSwap({ market: M, side: "sell", amountIn: 500_000_000n, amountOutMin: 9_000_000n, recipientId: "0.0.4242", deadlineSec: 1_900_000_000 });
    expect(Buffer.from(c.data).toString("hex").slice(0, 8)).toBe("ac9650d8"); // multicall(bytes[])
    expect(c.payableTinybar).toBe(500_000_000n);
    expect(c.tokenIn).toBe(M.whbarTokenId);
    const d = decodeSwap(c.data);
    expect(d.recipient.toLowerCase()).toBe(longZero("0.0.4242"));
    expect(d.amountIn).toBe(500_000_000n);
    expect(d.amountOutMinimum).toBe(9_000_000n);
    expect(d.deadline).toBe(1_900_000_000n);
    expect(d.tail).toBe("refundETH");
    expect(d.path).toBe(encodePath(M.whbarTokenId, M.poolFee, M.usdcTokenId));
  });

  it("HBAR out: router receives WHBAR, unwrapWHBAR pays the user, nothing payable", () => {
    const c = encodeSwap({ market: M, side: "buy", amountIn: 10_000_000n, amountOutMin: 400_000_000n, recipientId: "0.0.4242", deadlineSec: 1_900_000_000 });
    expect(c.payableTinybar).toBe(0n);
    const d = decodeSwap(c.data);
    expect(d.recipient.toLowerCase()).toBe(longZero(M.routerId));
    expect(d.tail).toBe("unwrapWHBAR");
    expect(d.unwrapRecipient!.toLowerCase()).toBe(longZero("0.0.4242"));
  });

  it("refuses unprotected swaps", () => {
    expect(() => encodeSwap({ market: M, side: "sell", amountIn: 1n, amountOutMin: 0n, recipientId: "0.0.1", deadlineSec: 1 })).toThrow(/amountOutMin/);
    expect(() => encodeSwap({ market: M, side: "sell", amountIn: 0n, amountOutMin: 1n, recipientId: "0.0.1", deadlineSec: 1 })).toThrow(/amountIn/);
  });

  it("minOut applies slippage in bps", () => {
    expect(minOut(1_000_000n, 50)).toBe(995_000n);
    expect(minOut(0n, 50)).toBe(0n);
  });
});

describe("mirror-node reads (mocked)", () => {
  it("quotes through QuoterV2 eth_call", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, body: JSON.parse(init!.body!) });
      return { ok: true, status: 200, json: async () => ({ result: encodeQuoteResult(1_955_530n) }) };
    };
    const q = new MirrorQuoter(M, "https://mirror.test", fetch);
    expect(await q.quote(M.whbarTokenId, M.usdcTokenId, 100_000_000n)).toBe(1_955_530n);
    expect(calls[0]!.url).toBe("https://mirror.test/api/v1/contracts/call");
    expect(calls[0]!.body.to).toBe(longZero(M.quoterId));
    expect(String(calls[0]!.body.data).slice(0, 10)).toMatch(/^0x[0-9a-f]{8}$/);
    expect(await hbarPriceUsd(q, M)).toBeCloseTo(1.95553);
  });

  it("surfaces quote failures", async () => {
    const fetch: FetchLike = async () => ({ ok: false, status: 400, json: async () => ({ _status: { messages: [{ message: "CONTRACT_REVERT_EXECUTED" }] } }) });
    await expect(new MirrorQuoter(M, "https://m", fetch).quote(M.whbarTokenId, M.usdcTokenId, 1n)).rejects.toThrow(/CONTRACT_REVERT_EXECUTED/);
  });

  it("reads allowances and schedule status", async () => {
    const fetch: FetchLike = async (url) => {
      if (url.includes("/allowances/tokens")) {
        return { ok: true, status: 200, json: async () => ({ allowances: [{ token_id: M.usdcTokenId, spender: M.routerId, amount: 25_000_000 }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ executed_timestamp: null, deleted: false, expiration_time: "4000000000.000000000", signatures: [{}] }) };
    };
    expect(await tokenAllowance("https://m", "0.0.9", M.usdcTokenId, M.routerId, fetch)).toBe(25_000_000n);
    expect(await scheduleStatus("https://m", "0.0.77", fetch)).toMatchObject({ executed: false, deleted: false, expired: false, signatures: 1 });
  });
});
