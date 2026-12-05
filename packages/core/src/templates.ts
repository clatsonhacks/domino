import { PYTH_FEEDS } from "./feeds.js";
import { parseChainSpec, type ChainSpec } from "./spec.js";

const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

/**
 * A repeating crypto-only chain: BTC move -> HBAR follows.
 * Crypto trades 24/7, so this chain can run every hour and produces
 * the volume of graded links that single macro events cannot.
 */
export function hourlyCryptoChain(
  startMs: number,
  opts: { btcPct?: number; hbarPct?: number; follower?: "HBAR" | "ETH" | "SOL" } = {},
): ChainSpec {
  const btcPct = opts.btcPct ?? 0.4;
  const follower = opts.follower ?? "HBAR";
  // HBAR is not on every Pyth plan; ETH and SOL are, and move more than BTC.
  const hbarPct = opts.hbarPct ?? (follower === "HBAR" ? 0.6 : 0.5);
  const f = follower.toLowerCase();
  const fSymbol = `Crypto.${follower}/USD` as const;
  const t0 = startMs;
  const id = `hourly-btc-${f}-${new Date(t0).toISOString().slice(0, 13).replace(/[-T:]/g, "")}`;
  return parseChainSpec({
    id,
    title: `BTC move -> ${follower} follows (hourly)`,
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
        id: `${f}_up`,
        label: `${follower} up >= ${hbarPct}% in the following 30 min`,
        parent: "btc_up",
        linkType: `btc->${f}`,
        source: {
          kind: "pyth_move",
          feedId: PYTH_FEEDS[fSymbol],
          symbol: fSymbol,
          direction: "up",
          threshold: { unit: "pct", value: hbarPct },
        },
        window: { start: iso(t0 + 30 * MIN), end: iso(t0 + 60 * MIN) },
      },
    ],
  });
}
