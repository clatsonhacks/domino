import { PYTH_FEEDS } from "@domino/core";
import type { FetchLike } from "@domino/oracle";

/**
 * A synthetic, deterministic market for the local simulation network. Prices are a pure
 * function of time (no state), so any timestamp — past or present — can be quoted, which
 * lets the evidence builder replay history exactly as it does against Pyth.
 *
 * Links are built in: US2Y leads DXY by 2 minutes, DXY leads BTC (inversely) by 2 minutes,
 * BTC leads HBAR by 2 minutes, with idiosyncratic noise on each, so the agents' conditional
 * probabilities have something real to find.
 */

const strip = (id: string) => id.toLowerCase().replace(/^0x/, "");
export const SIM_FEEDS = {
  us2y: strip(PYTH_FEEDS["InterestRate.US2Y"]),
  dxy: strip(PYTH_FEEDS["FX.USDXY"]),
  btc: strip(PYTH_FEEDS["Crypto.BTC/USD"]),
  hbar: strip(PYTH_FEEDS["Crypto.HBAR/USD"]),
};

/** Deterministic pseudo-random in [-1, 1] for an integer key. */
function noise(k: number, salt: number): number {
  let x = Math.imul(k ^ (salt * 0x9e3779b1), 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return ((x >>> 0) / 0xffffffff) * 2 - 1;
}

/** Smooth noise: interpolated per-minute values, so moves look continuous. */
function smooth(tSec: number, salt: number): number {
  const m = tSec / 60;
  const i = Math.floor(m);
  const f = m - i;
  const s = f * f * (3 - 2 * f);
  return noise(i, salt) * (1 - s) + noise(i + 1, salt) * s;
}

/** A "driver" factor: sum of smooth noise at a few speeds. */
function factor(tSec: number, salt: number): number {
  return smooth(tSec, salt) * 0.6 + smooth(tSec / 3, salt + 1) * 0.3 + smooth(tSec / 11, salt + 2) * 0.1;
}

const LAG = 120;

export function simPrice(feed: string, tSec: number): number {
  const rates = factor(tSec, 11);
  const dollar = 0.7 * factor(tSec - LAG, 11) + 0.3 * factor(tSec, 22);
  const btc = -0.6 * (0.7 * factor(tSec - 2 * LAG, 11) + 0.3 * factor(tSec - LAG, 22)) + 0.4 * factor(tSec, 33);
  const hbar = 0.75 * (-0.6 * (0.7 * factor(tSec - 3 * LAG, 11) + 0.3 * factor(tSec - 2 * LAG, 22)) + 0.4 * factor(tSec - LAG, 33)) + 0.25 * factor(tSec, 44);
  switch (strip(feed)) {
    case SIM_FEEDS.us2y:
      return 3.85 + 0.09 * rates; // yield in %
    case SIM_FEEDS.dxy:
      return 99.5 * (1 + 0.004 * dollar);
    case SIM_FEEDS.btc:
      return 96_000 * (1 + 0.012 * btc);
    case SIM_FEEDS.hbar:
      return 0.21 * (1 + 0.025 * hbar);
    default:
      throw new Error(`sim has no feed ${feed}`);
  }
}

/** Hermes-compatible fetch backed by the synthetic market (same response shape as /v2/updates/price). */
export function simHermesFetch(now: () => number = () => Date.now()): FetchLike {
  return async (url: string) => {
    const m = /\/v2\/updates\/price\/(latest|\d+)\?(.*)$/.exec(url);
    if (!m) return { ok: false, status: 404, json: async () => ({}) };
    const t = m[1] === "latest" ? Math.floor(now() / 1000) : Number(m[1]);
    if (t > Math.floor(now() / 1000) + 1) return { ok: false, status: 404, json: async () => ({ error: "future" }) };
    const ids = [...m[2]!.matchAll(/ids\[\]=([0-9a-fA-F]+)/g)].map((x) => x[1]!.toLowerCase());
    return {
      ok: true,
      status: 200,
      json: async () => ({
        binary: { encoding: "hex", data: [`51${t.toString(16)}${ids.map((i) => i.slice(0, 8)).join("")}`] },
        parsed: ids.map((id) => {
          const p = simPrice(id, t);
          const expo = -8;
          return {
            id,
            price: { price: String(Math.round(p * 1e8)), conf: String(Math.round(p * 1e8 * 0.0002)), expo, publish_time: t },
          };
        }),
      }),
    };
  };
}
