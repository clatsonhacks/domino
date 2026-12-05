import { canonicalJson, sha256Hex, type ChainSpec } from "@domino/core";
import type { ChainLedger } from "@domino/hedera";
import { nodeOrder, type MarketView } from "@domino/markets";
import type { Address, Hex } from "viem";

/** What the relay needs from the markets client (the real client implements it; tests fake it). */
export interface MarketsPort {
  list(): Promise<Address[]>;
  view(market: Address): Promise<MarketView>;
  specHashOf(market: Address): Promise<Hex>;
  resolveNode(market: Address, node: number, happened: boolean): Promise<Hex>;
  cancel(market: Address): Promise<Hex>;
}

export interface RelayChains {
  /** The chain's spec and ledger, or undefined when this operator does not run the chain. */
  chain(chainId: string): Promise<{ spec: ChainSpec; ledger: ChainLedger } | undefined>;
}

export interface MarketRelayResult {
  resolved: number;
  cancelled: number;
  skipped: number;
  errors: number;
}

/**
 * Carry resolutions from Hedera to the market contracts. For every open market whose chain this
 * operator runs: each node the HCS ledger has resolved is reported on the market (resolver key),
 * and a node that ended `invalid` cancels the market so traders are refunded.
 *
 * Safe to run every tick: the market's own `resolvedMask` is read first, so nothing is sent twice,
 * and one failing market never stops the others.
 */
export async function relayMarkets(
  markets: MarketsPort,
  chains: RelayChains,
  log: (m: string) => void = () => {},
): Promise<MarketRelayResult> {
  const out: MarketRelayResult = { resolved: 0, cancelled: 0, skipped: 0, errors: 0 };
  for (const address of await markets.list()) {
    try {
      const view = await markets.view(address);
      if (view.status !== "Open") {
        out.skipped++;
        continue;
      }
      const c = await chains.chain(view.chainId);
      if (!c) {
        out.skipped++;
        continue;
      }
      // Only act on a market that was created for exactly this chain spec.
      const expected = `0x${sha256Hex(canonicalJson(c.spec))}`;
      if ((await markets.specHashOf(address)).toLowerCase() !== expected.toLowerCase()) {
        log(`[market ${address}] spec hash does not match chain ${view.chainId}; ignored`);
        out.skipped++;
        continue;
      }
      const order = nodeOrder(c.spec);
      const invalid = c.ledger.unresolved.find((u) => u.reason.startsWith("invalid") && order.some((n) => n.id === u.nodeId));
      if (invalid) {
        await markets.cancel(address);
        out.cancelled++;
        log(`[market ${address}] ${invalid.nodeId} was invalid (${invalid.reason}); market cancelled, traders can refund`);
        continue;
      }
      for (let i = 0; i < order.length; i++) {
        if ((view.resolvedMask >> i) & 1) continue;
        const outcome = c.ledger.outcomes[order[i]!.id];
        if (outcome === undefined) continue;
        await markets.resolveNode(address, i, outcome);
        out.resolved++;
        log(`[market ${address}] ${order[i]!.id} ${outcome ? "HAPPENED" : "did not happen"}: market repriced`);
      }
    } catch (e) {
      out.errors++;
      log(`[market ${address}] relay error: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  return out;
}
