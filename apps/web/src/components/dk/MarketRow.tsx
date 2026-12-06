import { currencyName, isTestDollar } from "@/lib/markets";
import Link from "next/link";
import type { ChainNode } from "@/lib/chain";
import type { MarketListItem } from "@/lib/markets";
import { MiniChain } from "./ChainGraph";
import { Num, Pill } from "./Page";

export const probOf = (m: MarketListItem, i: number) => Number(m.view.nodePrices[i] ?? 0) / 1e16;

/** A listed market's events, in order, with their chance or outcome. */
export function marketNodes(m: MarketListItem): ChainNode[] {
  return m.chain!.nodes.map((n, i) => ({
    id: n.id,
    label: n.label,
    parent: i === 0 ? null : m.chain!.nodes[i - 1]!.id,
    prob: probOf(m, i),
    resolved: ((m.view.resolvedMask >> i) & 1) === 1 ? (((m.view.outcomeMask >> i) & 1) === 1 ? "happened" : "did not happen") : null,
  }));
}

/** One market as a list row, after the reference's worlds list. */
export default function MarketRow({ m }: { m: MarketListItem }) {
  const nodes = m.chain!.nodes;
  const open = m.view.status === "Open";
  const resolved = nodes.filter((_, i) => (m.view.resolvedMask >> i) & 1).length;
  const last = nodes.length - 1;
  const headline =
    ((m.view.resolvedMask >> last) & 1) === 1
      ? ((m.view.outcomeMask >> last) & 1) === 1
        ? "happened"
        : "did not happen"
      : `${probOf(m, last).toFixed(0)}%`;
  return (
    <li>
      <Link href={`/markets/${m.address}`} className="dk-list__row">
        <span className="dk-list__main">
          <span className="dk-pills">
            <Pill tone={open ? "live" : m.view.status === "Settled" ? "good" : "bad"}>
              {m.view.status} · {nodes.length} linked events
            </Pill>
            <Pill tone="quiet">{m.network === "base-sepolia" ? "base" : "hedera"}</Pill>
            {m.chain?.category && <Pill tone="quiet">{m.chain.category}</Pill>}
            <Pill tone={isTestDollar(m.currency) ? "quiet" : "good"}>{isTestDollar(m.currency) ? "test $" : "USDC"}</Pill>
            {resolved > 0 && open && <Pill>{resolved} resolved</Pill>}
          </span>
          <span className="dk-list__q">{nodes[last]!.label}</span>
          <MiniChain nodes={marketNodes(m)} />
          <span className="dk-list__note">{m.address.slice(0, 18)}…{m.address.slice(-8)}</span>
        </span>
        <span className="dk-list__nums">
          <Num k="Chance, last event" v={headline} />
          <Num k="First event" v={((m.view.resolvedMask & 1) === 1 ? ((m.view.outcomeMask & 1) === 1 ? "happened" : "no") : `${probOf(m, 0).toFixed(0)}%`)} />
          <Num k="Liquidity" v={`${(Number(m.view.b) / 1e6).toFixed(0)} ${currencyName(m.currency)}`} />
          <Num k="Fee" v={`${m.view.feeBps / 100}%`} />
        </span>
      </Link>
    </li>
  );
}
