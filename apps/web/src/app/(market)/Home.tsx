"use client";

import Link from "next/link";
import { useAgentUI } from "@/components/dk/agentStore";
import { ChainGraph } from "@/components/dk/ChainGraph";
import { IArrow } from "@/components/dk/Icons";
import MarketRow from "@/components/dk/MarketRow";
import { Facts, PageHead } from "@/components/dk/Page";
import { fmtPct, linkFromPaths, shortLabel, type ChainLink, type ChainNode } from "@/lib/chain";
import { useMarket, useMarkets, type MarketDetail } from "@/lib/markets";

const HOW = [
  ["Name the last domino", "Say the one event you care about, in words: “ETH falls 1% tomorrow at 15:00”.", "you"],
  ["Find what pushes it", "The builder searches ten days of Pyth prices for the earlier events that move it, and keeps a link only if history really backs it.", "builder"],
  ["Lock the rules", "The events, their order and their rules are written to a Hedera topic. Nobody can change them afterwards.", "hedera"],
  ["Price every link", "Four AI specialists and a critic forecast each link, sealed on Hedera before the deadline. The market opens at their forecast.", "agents"],
  ["Trade any link", "Buy any event, or an event only if the one before falls. One market maker prices every path through the market.", "market"],
  ["Let them fall", "Each event settles from its oracle: Pyth for prices, the multi-source news oracle for events like a signed order. When one falls, the outcomes it rules out drop to zero and the events after it reprice.", "oracle"],
];

type Spec = { nodes: { id: string; parent?: string | null; window: { start: string; end: string } }[] } | undefined;

function graphOf(m: MarketDetail): { nodes: ChainNode[]; links: Record<string, ChainLink | undefined> } {
  const spec = (m as MarketDetail & { spec?: Spec }).spec;
  const nodes: ChainNode[] = m.events.map((e, i) => {
    const sn = spec?.nodes.find((n) => n.id === e.id);
    return { id: e.id, label: e.label, parent: sn ? (sn.parent ?? null) : i === 0 ? null : m.events[i - 1]!.id, prob: e.probability, resolved: e.resolved, window: sn?.window };
  });
  const links: Record<string, ChainLink | undefined> = {};
  for (const n of nodes) if (n.parent) links[n.id] = linkFromPaths(m.paths, n.parent, n.id);
  return { nodes, links };
}

function LiveChain({ address }: { address: string }) {
  const { data: m } = useMarket(address);
  if (!m) return <p className="dk-thinking">reading the chain from hedera</p>;
  const { nodes, links } = graphOf(m);
  const first = nodes[0]!;
  const second = nodes[1];
  const l = second ? links[second.id] : undefined;
  return (
    <div className="dk-card">
      <div className="dk-card__head">
        <span className="dk-card__label">live on hedera · {m.title}</span>
        <Link href={`/markets/${address}`} className="dk-card__meta dk-accent">
          trade this market →
        </Link>
      </div>
      <ChainGraph nodes={nodes} links={links} />
      {second && l && Number.isFinite(l.yes - l.no) && (
        <p className="dk-card__foot">
          Read it left to right: if {shortLabel(first.label)} falls, the market gives {shortLabel(second.label)} a {fmtPct(l.yes)} chance to follow; if it holds, only {fmtPct(l.no)}. That gap of {Math.round(l.yes - l.no)} points is the link, and it is
          what you trade.
        </p>
      )}
    </div>
  );
}

export function Home() {
  const { data } = useMarkets();
  const ask = useAgentUI((s) => s.ask);
  const markets = (data ?? []).filter((m) => m.chain).sort((a, b) => (a.view.status === "Open" ? -1 : 0) - (b.view.status === "Open" ? -1 : 0));
  const open = markets.filter((m) => m.view.status === "Open");
  const links = markets.reduce((n, m) => n + m.chain!.nodes.length - 1, 0);
  const featured = open[0] ?? markets[0];
  return (
    <>
      <section className="dk-hero">
        <div className="dk-hero__hex" aria-hidden />
        <div className="dk-hero__ring" aria-hidden />
        <div className="dk-hero__inner">
          <h1 className="dk-hero__title">
            One Event
            <br />
            <em>Tips</em> the Next
          </h1>
          <div className="dk-hero__script">like dominoes</div>
          <div className="dk-hero__sub">
            <span />
            <p className="dk-hero__claim">Trade what follows, not just the event.</p>
            <div className="dk-hero__cta">
              <Link href="/create" className="dk-btn is-ghost">
                Create a market
              </Link>
              <button className="dk-arrow" onClick={() => ask("Which chains are live, and which event is most likely to fall first?")} aria-label="Ask the agent">
                <IArrow style={{ width: 18, height: 18 }} />
              </button>
            </div>
          </div>
        </div>
        <div className="dk-ticks" aria-hidden />
      </section>

      <section className="dk-page" style={{ paddingTop: 90 }}>
        <div className="dk-container">
          <PageHead
            label="a live market"
            title="Watch one event"
            accent="push the next."
            lede="Markets elsewhere ask one question at a time. Here one market covers linked events: Trump signs a tariff order, then the dollar slips, then gold rises. Each tile is an event, each rail between them is a link with its own price. When an earlier event settles on Hedera, the market reprices the events after it on the next relay tick."
            authority={`hedera testnet · ${open.length} markets open · relay running`}
          />
          {featured && <LiveChain address={featured.address} />}
        </div>
      </section>

      <section className="dk-page" style={{ paddingTop: 30 }}>
        <div className="dk-container">
          <PageHead label="every market" title="Every market" accent="links its events." />
          <Facts
            items={[
              ["Markets open", String(open.length)],
              ["Markets in all", String(markets.length)],
              ["Links priced", String(links)],
              ["Settles from", "Pyth + news"],
            ]}
          />
          <ul className="dk-list">
            {markets.slice(0, 6).map((m) => (
              <MarketRow key={`${m.network}:${m.address}`} m={m} />
            ))}
          </ul>
          <div style={{ marginTop: 24, display: "flex", gap: 10 }}>
            <Link href="/markets" className="dk-btn is-ghost">
              All markets
            </Link>
          </div>
        </div>
      </section>

      <section className="dk-page" style={{ paddingTop: 30 }}>
        <div className="dk-container">
          <PageHead label="how a market is made" title="Say the last event." accent="Get the whole market." />
          <div className="dk-card">
            <div className="dk-card__head">
              <span className="dk-card__label">from one sentence to a chain that settles itself</span>
              <span className="dk-card__meta">6 steps · all on hedera</span>
            </div>
            {HOW.map(([t, d, tag], i) => (
              <div key={t} className="dk-stage is-done">
                <span className="dk-stage__n">{String(i + 1).padStart(2, "0")}</span>
                <span className="dk-stage__rail">
                  <span className="dk-stage__mark" />
                </span>
                <div>
                  <div className="dk-stage__top">
                    <span className="dk-stage__label">{t}</span>
                    <span className="dk-stage__tag">{tag}</span>
                  </div>
                  <p className="dk-stage__detail">{d}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
