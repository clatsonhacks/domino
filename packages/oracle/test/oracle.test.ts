import { describe, expect, it } from "vitest";
import { parseChainSpec } from "@domino/core";
import { KalshiClient, PythClient, resolvePriceNode, scalePrice, type FetchLike } from "../src/index.js";

const HBAR = "0x3728e591097635310e6341af53db8b7ee42da9b3a8d918f9463ce9cca886dfbd";

/** Fake Hermes that returns a price depending on the requested timestamp. */
function fakeHermes(pricesByTime: Record<number, number>, calls: string[] = []): FetchLike {
  return async (url, init) => {
    calls.push(url + " " + JSON.stringify(init?.headers ?? {}));
    const m = url.match(/\/v2\/updates\/price\/(\d+)\?/);
    const t = m ? Number(m[1]) : 0;
    const price = pricesByTime[t] ?? 0;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        binary: { encoding: "hex", data: [`deadbeef${t}`] },
        parsed: [{ id: HBAR.slice(2), price: { price: String(Math.round(price * 1e8)), conf: "1000", expo: -8, publish_time: t } }],
      }),
    };
  };
}

describe("PythClient", () => {
  it("scales fixed-point prices", () => {
    expect(scalePrice("12345678", -8)).toBeCloseTo(0.12345678, 12);
  });

  it("requests by timestamp, sends the API key, and hashes the signed update", async () => {
    const calls: string[] = [];
    const pyth = new PythClient({ apiKey: "k", fetch: fakeHermes({ 1000: 0.2 }, calls) });
    const [p] = await pyth.at([HBAR], 1000);
    expect(p!.price).toBeCloseTo(0.2, 8);
    expect(p!.publishTime).toBe(1000);
    expect(p!.updateHash).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[0]).toContain("/v2/updates/price/1000?ids[]=3728e591");
    expect(calls[0]).toContain('"Authorization":"Bearer k"');
  });

  it("explains an auth failure", async () => {
    const pyth = new PythClient({ fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
    await expect(pyth.latest([HBAR])).rejects.toThrow(/PYTH_API_KEY/);
  });
});

describe("resolvePriceNode", () => {
  const spec = parseChainSpec({
    id: "t",
    title: "t",
    commitDeadline: "2026-12-10T00:00:00Z",
    nodes: [
      {
        id: "root", label: "r", parent: null, linkType: "root",
        source: { kind: "release_value", series: "x", comparator: ">=", value: 1 },
        window: { start: "2026-12-10T00:00:00Z", end: "2026-12-10T00:01:00Z" },
      },
      {
        id: "hbar_down", label: "h", parent: "root", linkType: "x->hbar",
        source: { kind: "pyth_move", feedId: HBAR, symbol: "Crypto.HBAR/USD", direction: "down", threshold: { unit: "pct", value: 1.5 } },
        window: { start: "2026-12-10T00:01:00Z", end: "2026-12-10T04:01:00Z" },
      },
    ],
  });
  const node = spec.nodes[1]!;
  const s = Date.parse(node.window.start) / 1000;
  const e = Date.parse(node.window.end) / 1000;

  it("resolves from prints at the pre-registered window boundaries", async () => {
    const pyth = new PythClient({ fetch: fakeHermes({ [s]: 0.2, [e]: 0.196 }) });
    const r = await resolvePriceNode(node, pyth);
    expect(r.resolution).toMatchObject({ status: "resolved", happened: true });
    expect(r.evidence.map((x) => x.publishTime)).toEqual([s, e]);
  });

  it("does not resolve a small move as happened", async () => {
    const pyth = new PythClient({ fetch: fakeHermes({ [s]: 0.2, [e]: 0.199 }) });
    const r = await resolvePriceNode(node, pyth);
    expect(r.resolution).toMatchObject({ status: "resolved", happened: false });
  });
});

describe("KalshiClient", () => {
  it("uses the bid/ask midpoint", async () => {
    const k = new KalshiClient({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ market: { ticker: "T", yes_bid: 40, yes_ask: 44 } }) }) });
    expect(await k.impliedProbability("T")).toBeCloseTo(0.42, 10);
  });
  it("falls back to last price", async () => {
    const k = new KalshiClient({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ market: { ticker: "T", last_price: 37 } }) }) });
    expect(await k.impliedProbability("T")).toBeCloseTo(0.37, 10);
  });
});
