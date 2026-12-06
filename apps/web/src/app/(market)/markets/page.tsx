"use client";

import { useState } from "react";
import MarketRow from "@/components/dk/MarketRow";
import { Facts, PageHead } from "@/components/dk/Page";
import { useMarkets } from "@/lib/markets";

const FILTERS = ["all", "open", "settled", "hedera", "base"] as const;

export default function MarketsPage() {
  const { data, error, isLoading } = useMarkets();
  const [f, setF] = useState<(typeof FILTERS)[number]>("all");
  const all = (data ?? []).filter((m) => m.chain);
  const rows = all
    .filter((m) => (f === "open" ? m.view.status === "Open" : f === "settled" ? m.view.status === "Settled" : f === "hedera" ? m.network === "hedera-testnet" : f === "base" ? m.network === "base-sepolia" : true))
    .sort((a, b) => (a.view.status === "Open" ? -1 : 0) - (b.view.status === "Open" ? -1 : 0));
  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="chains"
          title="Every market links its events,"
          accent="priced link by link."
          lede="Up to six events in a row, each one pushing the next, with one market maker across every path. Each market opened at the AI forecasters' sealed forecast; price events settle from Pyth and news events from the multi-source news oracle, all recorded on Hedera."
          authority={`hedera testnet · factory 0xdd4f…0fe7 · pays USDC · ${all.length} markets`}
        />
        <Facts
          items={[
            ["Markets", String(all.length)],
            ["Live", String(all.filter((m) => m.view.status === "Open").length)],
            ["Fallen", String(all.filter((m) => m.view.status === "Settled").length)],
            ["On Hedera", String(all.filter((m) => m.network === "hedera-testnet").length)],
          ]}
        />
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
        {!isLoading && rows.length === 0 && <p className="dk-note">No markets in this view.</p>}
      </div>
    </section>
  );
}
