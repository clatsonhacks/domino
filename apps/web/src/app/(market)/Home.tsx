"use client";

import Link from "next/link";
import { useAgentUI } from "@/components/dk/agentStore";
import { IArrow } from "@/components/dk/Icons";
import MarketRow from "@/components/dk/MarketRow";
import { Facts, PageHead } from "@/components/dk/Page";
import { useMarkets } from "@/lib/markets";

const HOW = [
  ["Say it", "Name the event you care about, in words, on the Ask or Create page.", "you"],
  ["Linked", "The builder finds the earlier events that drive it in 10 days of Pyth history, and keeps only links that hold up statistically.", "builder"],
  ["Locked", "The chain is registered on a Hedera topic. Its rules can never change.", "hedera"],
  ["Forecast", "Four AI specialists and a critic forecast every link, sealed on Hedera before the deadline.", "agents"],
  ["Live", "The market opens at their forecast. One market maker prices every path through the chain.", "market"],
  ["Falls", "Each event resolves from Pyth. Paths it rules out drop to zero and the rest reprice at once.", "oracle"],
];

export function Home() {
  const { data } = useMarkets();
  const ask = useAgentUI((s) => s.ask);
  const markets = (data ?? []).filter((m) => m.chain).sort((a, b) => (a.view.status === "Open" ? -1 : 0) - (b.view.status === "Open" ? -1 : 0));
  const open = markets.filter((m) => m.view.status === "Open");
  return (
    <>
      <section className="dk-hero">
        <div className="dk-hero__hex" aria-hidden />
        <div className="dk-hero__ring" aria-hidden />
        <div className="dk-hero__inner">
          <h1 className="dk-hero__title">
            Every Link
            <br />
            <em>Priced</em>
          </h1>
          <div className="dk-hero__script">Together</div>
          <div className="dk-hero__sub">
            <span />
            <p className="dk-hero__claim">Every market here is a chain of events.</p>
            <div className="dk-hero__cta">
              <Link href="/create" className="dk-btn is-ghost">
                Create a market
              </Link>
              <button className="dk-arrow" onClick={() => ask("What markets are open, and what do the agents expect?")} aria-label="Ask the agent">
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
            label="live now"
            title="When one falls,"
            accent="the rest reprice."
            lede="A market on Domino is not one question. It is the chain of events behind it: the Fed moves the dollar, the dollar moves BTC, BTC moves ETH. When an earlier event resolves on Hedera, everything after it reprices in seconds."
            authority={`hedera testnet · ${open.length} open · ${markets.length} markets · relay live`}
          />
          <Facts
            items={[
              ["Open now", String(open.length)],
              ["Markets", String(markets.length)],
              ["Events priced", String(markets.reduce((n, m) => n + m.chain!.nodes.length, 0))],
              ["Settles from", "Pyth"],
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
          <PageHead label="how it works" title="Say it once." accent="Get the whole chain." />
          <div className="dk-card">
            <div className="dk-card__head">
              <span className="dk-card__label">from a sentence to a settled market</span>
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
