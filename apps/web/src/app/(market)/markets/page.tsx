"use client";

import { useState } from "react";
import MarketRow from "@/components/dk/MarketRow";
import { Facts, PageHead } from "@/components/dk/Page";
import { useMarkets, type Category, type MarketListItem } from "@/lib/markets";

const FILTERS = ["all", "open", "settled", "usdc", "test $"] as const;
const CATEGORIES: (Category | "all")[] = ["all", "sports", "politics", "economy", "crypto"];

/** Every word of the query must appear in the chain's title, events or category. */
const matches = (m: MarketListItem, q: string) => {
  const text = [m.chain?.title, m.chain?.category, ...(m.chain?.nodes.map((n) => n.label) ?? [])].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
};

export default function MarketsPage() {
  const { data, error, isLoading } = useMarkets();
  const [f, setF] = useState<(typeof FILTERS)[number]>("all");
  const [cat, setCat] = useState<Category | "all">("all");
  const [q, setQ] = useState("");
  const all = (data ?? []).filter((m) => m.chain);
  const count = (c: Category | "all") => (c === "all" ? all.length : all.filter((m) => m.chain?.category === c).length);
  const rows = all
    .filter((m) => (f === "open" ? m.view.status === "Open" : f === "settled" ? m.view.status === "Settled" : f === "usdc" ? m.currency !== "tUSDC" : f === "test $" ? m.currency === "tUSDC" : true))
    .filter((m) => cat === "all" || m.chain?.category === cat)
    .filter((m) => matches(m, q))
    .sort((a, b) => (a.view.status === "Open" ? -1 : 0) - (b.view.status === "Open" ? -1 : 0));
  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="chains"
          title="Every market links its events,"
          accent="priced link by link."
          lede="Up to six events in a row, each one pushing the next, with one market maker across every path. Each market opened at the AI forecasters' sealed forecast; price events settle from Pyth and news events from the multi-source news oracle, all recorded on Hedera."
          authority={`hedera testnet · pays USDC or test dollars · ${all.length} markets`}
        />
        <Facts
          items={[
            ["Markets", String(all.length)],
            ["Live", String(all.filter((m) => m.view.status === "Open").length)],
            ["Fallen", String(all.filter((m) => m.view.status === "Settled").length)],
            ["Paying USDC", String(all.filter((m) => m.currency !== "tUSDC").length)],
          ]}
        />
        <input
          className="dk-search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search markets: Arsenal, tariff, gold, BTC…"
          aria-label="Search markets"
        />
        <div className="dk-cats" role="group" aria-label="Category">
          {CATEGORIES.map((c) => (
            <button key={c} type="button" className={cat === c ? "is-on" : ""} aria-pressed={cat === c} onClick={() => setCat(c)}>
              {c} <small>{count(c)}</small>
            </button>
          ))}
        </div>
        <div className="dk-tabs" role="tablist" style={{ marginBottom: 22 }}>
          {FILTERS.map((x) => (
            <button key={x} className={f === x ? "is-on" : ""} onClick={() => setF(x)} role="tab" aria-selected={f === x}>
              {x}
            </button>
          ))}
        </div>
        {error && <p className="dk-warn">{error.message}</p>}
        {isLoading && <p className="dk-thinking">reading markets from hedera</p>}
        <ul className="dk-list">
          {rows.map((m) => (
            <MarketRow key={`${m.network}:${m.address}`} m={m} />
          ))}
        </ul>
        {!isLoading && rows.length === 0 && <p className="dk-note">{q ? `No market matches “${q}”.` : "No markets in this view."}</p>}
      </div>
    </section>
  );
}
