import { createHash } from "node:crypto";
import {
  realisedVol,
  resolveKalshiShift,
  resolveReleaseValue,
  type ChainNode,
  type ChainSpec,
  type Resolution,
} from "@domino/core";
import { parseBlsSeries, resolvePriceNode, type BlsClient, type KalshiClient, type PriceSource } from "@domino/oracle";
import type { ResolutionMessage } from "@domino/hedera";
import type { DataStore } from "./store.js";

export interface ResolverDeps {
  pyth: PriceSource;
  /** Extra wait after a price window closes before resolving (the free Pyth MCP plan is 15 minutes delayed). */
  priceDelaySec?: number;
  kalshi: KalshiClient;
  bls: BlsClient;
  store: DataStore;
}

/** Seconds after a window ends before a price node is resolved (lets prints land). */
export const PRICE_GRACE_SEC = 30;
/** Max distance between a Kalshi snapshot and the window boundary it stands for. */
export const KALSHI_STALENESS_SEC = 120;
/** How long after a release window opens we keep polling before declaring the node invalid. */
export const RELEASE_TIMEOUT_SEC = 6 * 3600;
/** Pre-registered lookback for sigma thresholds: realised vol over the 24h before the window. */
export const SIGMA_LOOKBACK_SEC = 24 * 3600;

const sec = (iso: string) => Date.parse(iso) / 1000;
const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

function message(spec: ChainSpec, node: ChainNode, resolution: Resolution, evidence: ResolutionMessage["evidence"]): ResolutionMessage {
  return { type: "resolution", chainId: spec.id, nodeId: node.id, resolution, evidence };
}

/**
 * Take Kalshi snapshots that are due (window start/end). Snapshots must be taken close to the
 * boundary; the resolver cannot take one late and pretend it was on time.
 */
export async function snapshotKalshi(spec: ChainSpec, deps: ResolverDeps, nowSec: number): Promise<void> {
  for (const node of spec.nodes) {
    if (node.source.kind !== "kalshi_shift") continue;
    for (const at of ["start", "end"] as const) {
      const boundary = sec(at === "start" ? node.window.start : node.window.end);
      if (nowSec < boundary || nowSec > boundary + KALSHI_STALENESS_SEC) continue;
      try {
        const probability = await deps.kalshi.impliedProbability(node.source.marketTicker);
        await deps.store.addKalshiSnapshot(spec.id, { nodeId: node.id, at, probability, observedAt: nowSec });
      } catch {
        /* retried on the next tick while still inside the staleness window */
      }
    }
  }
}

/**
 * Resolutions due now for nodes not yet decided. Returns nothing for a node that is not
 * due yet or is still waiting on data (e.g. a release not published yet).
 */
export async function dueResolutions(
  spec: ChainSpec,
  decided: Set<string>,
  deps: ResolverDeps,
  nowSec: number,
): Promise<ResolutionMessage[]> {
  const out: ResolutionMessage[] = [];
  for (const node of spec.nodes) {
    if (decided.has(node.id)) continue;
    const start = sec(node.window.start);
    const end = sec(node.window.end);
    const src = node.source;

    if (src.kind === "pyth_move") {
      if (nowSec < end + Math.max(PRICE_GRACE_SEC, deps.priceDelaySec ?? 0)) continue;
      let sigma: number | undefined;
      if (src.threshold.unit === "sigma") {
        const hist = await deps.pyth.history([src.feedId], start - SIGMA_LOOKBACK_SEC, start, 3600);
        const prices = (Object.values(hist)[0] ?? []).map((p) => p.price);
        if (prices.length >= 3) sigma = realisedVol(prices) * Math.sqrt((end - start) / 3600);
      }
      try {
        const ev = await resolvePriceNode(node, deps.pyth, { sigma });
        out.push(message(spec, node, ev.resolution, ev.evidence));
      } catch (e) {
        // Hermes outage: try again next tick. A missing print well after the window is final.
        if (nowSec > end + Math.max(PRICE_GRACE_SEC, deps.priceDelaySec ?? 0) + 3600) {
          out.push(message(spec, node, { status: "invalid", reason: `no prints: ${(e as Error).message}` }, []));
        }
      }
    } else if (src.kind === "kalshi_shift") {
      if (nowSec < end) continue;
      const snaps = (await deps.store.kalshiSnapshots(spec.id)).filter((s) => s.nodeId === node.id);
      const s0 = snaps.find((s) => s.at === "start");
      const s1 = snaps.find((s) => s.at === "end");
      if (!s1 && nowSec <= end + KALSHI_STALENESS_SEC) continue; // end snapshot still possible
      if (!s0 || !s1) {
        out.push(message(spec, node, { status: "invalid", reason: `missing ${!s0 ? "start" : "end"} snapshot` }, []));
        continue;
      }
      const evidence = [s0, s1].map((s) => ({
        source: `kalshi:${src.marketTicker}:${s.at}`,
        publishTime: s.observedAt,
        updateHash: sha(s),
        price: s.probability,
      }));
      out.push(message(spec, node, resolveKalshiShift(src, s0.probability, s1.probability), evidence));
    } else if (src.kind === "release_value") {
      if (nowSec < start) continue;
      try {
        const v = await deps.bls.value(parseBlsSeries(src.series));
        if (!v) {
          if (nowSec > start + RELEASE_TIMEOUT_SEC) {
            out.push(message(spec, node, { status: "invalid", reason: "release not published in time" }, []));
          }
          continue;
        }
        out.push(
          message(spec, node, resolveReleaseValue(src, v.value), [
            { source: `bls:${src.series}`, publishTime: nowSec, updateHash: sha(v.inputs), price: v.value },
          ]),
        );
      } catch (e) {
        if (nowSec > start + RELEASE_TIMEOUT_SEC) {
          out.push(message(spec, node, { status: "invalid", reason: (e as Error).message }, []));
        }
      }
    } else {
      // Judgment nodes settle only through independent review; flag once when due.
      if (nowSec < end) continue;
      out.push(message(spec, node, { status: "needs_review", reason: "awaiting independent resolvers" }, []));
    }
  }
  return out;
}
