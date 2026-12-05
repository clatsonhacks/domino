import { PYTH_FEEDS } from "./feeds.js";
import { parseChainSpec, type ChainSpec } from "./spec.js";

const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

/**
 * A repeating crypto-only chain: BTC move -> HBAR follows.
 * Crypto trades 24/7, so this chain can run every hour and produces
 * the volume of graded links that single macro events cannot.
 */
export function hourlyCryptoChain(startMs: number, opts: { btcPct?: number; hbarPct?: number } = {}): ChainSpec {
  const btcPct = opts.btcPct ?? 0.4;
  const hbarPct = opts.hbarPct ?? 0.6;
  const t0 = startMs;
  const id = `hourly-btc-hbar-${new Date(t0).toISOString().slice(0, 13).replace(/[-T:]/g, "")}`;
  return parseChainSpec({
    id,
    title: "BTC move -> HBAR follows (hourly)",
    commitDeadline: iso(t0),
    nodes: [
      {
        id: "btc_up",
        label: `BTC up >= ${btcPct}% in 30 min`,
        parent: null,
        linkType: "root:btc_move",
        source: {
          kind: "pyth_move",
          feedId: PYTH_FEEDS["Crypto.BTC/USD"],
          symbol: "Crypto.BTC/USD",
          direction: "up",
          threshold: { unit: "pct", value: btcPct },
        },
        window: { start: iso(t0), end: iso(t0 + 30 * MIN) },
      },
      {
        id: "hbar_up",
        label: `HBAR up >= ${hbarPct}% in the following 30 min`,
        parent: "btc_up",
        linkType: "btc->hbar",
        source: {
          kind: "pyth_move",
          feedId: PYTH_FEEDS["Crypto.HBAR/USD"],
          symbol: "Crypto.HBAR/USD",
          direction: "up",
          threshold: { unit: "pct", value: hbarPct },
        },
        window: { start: iso(t0 + 30 * MIN), end: iso(t0 + 60 * MIN) },
      },
    ],
  });
}
