"use client";

import { useMemo, useState } from "react";
import { TRADE_STATUS, TradeCard, tradeStatus, usd, type TradeStatusKey } from "@/components/trades/TradeCard";
import { Button, EmptyState, InlineBanner, PageHeader, Panel, Segmented, Skeleton } from "@/components/shell/Panel";
import { useTrades } from "@/lib/api";
import { fmtPct, fmtPp } from "@/lib/format";

type Filter = "all" | TradeStatusKey;
const ORDER: TradeStatusKey[] = ["executed", "scheduled", "dry_run", "decided", "blocked", "failed", "abstained"];

export function TradesScreen() {
  const q = useTrades();
  const [filter, setFilter] = useState<Filter>("all");
  const [chain, setChain] = useState("all");
  const trades = useMemo(() => (q.data ?? []).slice().sort((a, b) => Number(b.ts.split(".")[0]) - Number(a.ts.split(".")[0])), [q.data]);
  const chains = useMemo(() => [...new Set(trades.map((t) => t.chainId))], [trades]);
  const shown = trades.filter(
    (t) =>
      (chain === "all" || t.chainId === chain) &&
      (filter === "all" || tradeStatus(t) === filter),
  );
  const stats = useMemo(() => {
    const abstain = trades.filter((t) => t.action === "abstain").length;
    return {
      total: trades.length,
      executed: trades.filter((t) => tradeStatus(t) === "executed").length,
      dryRun: trades.filter((t) => tradeStatus(t) === "dry_run").length,
      byStatus: Object.fromEntries(ORDER.map((k) => [k, trades.filter((t) => tradeStatus(t) === k).length])) as Record<TradeStatusKey, number>,
      meanAbsEdge: (() => {
        const e = trades.filter((t) => t.edge !== undefined).map((t) => Math.abs(t.edge!));
        return e.length ? e.reduce((a, b) => a + b, 0) / e.length : undefined;
      })(),
      sized: trades.reduce((a, t) => a + (t.action !== "abstain" ? (t.sizeUsd ?? 0) : 0), 0),
      buys: trades.filter((t) => t.action === "buy").length,
      sells: trades.filter((t) => t.action === "sell").length,
      abstain,
      abstainShare: trades.length ? abstain / trades.length : 0,
    };
  }, [trades]);

  // Histogram of decision probability by action.
  const bins = useMemo(() => {
    const b = Array.from({ length: 10 }, () => ({ buy: 0, sell: 0, abstain: 0 }));
    for (const t of trades) b[Math.min(9, Math.floor(t.probability * 10))]![t.action]++;
    return b;
  }, [trades]);
  const maxBin = Math.max(1, ...bins.map((x) => x.buy + x.sell + x.abstain));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader slug={<>TRADING DESK · DECISIONS POSTED TO EACH CHAIN&apos;S HCS TOPIC BEFORE EXECUTION</>} title="Trades">
        The desk compares the chain&apos;s consensus with the market (or baseline) after every resolution, sizes with fractional Kelly under hard limits, and buys, sells or abstains on the targeted node&apos;s window. It stays silent until the commit deadline. Abstentions are posted with their reason.
      </PageHeader>
      {q.isError && (
        <InlineBanner tone="error" action={<Button onClick={() => q.refetch()}>Retry</Button>}>
          {q.error.message}
        </InlineBanner>
      )}

      <dl className="grid grid-cols-2 overflow-hidden rounded-[var(--radius-md)] border border-line-700 bg-ink-850 md:grid-cols-6">
        {[
          { k: "Decisions", v: stats.total },
          { k: "Executed / dry run", v: `${stats.executed} / ${stats.dryRun}` },
          { k: "Buys / sells", v: `${stats.buys} / ${stats.sells}` },
          { k: "Abstains", v: `${stats.abstain} (${fmtPct(stats.abstainShare, { resolved: true })})` },
          { k: "Mean |edge|", v: stats.meanAbsEdge !== undefined ? fmtPp(stats.meanAbsEdge).replace("+", "") : "—" },
          { k: "Sized", v: usd(stats.sized) },
        ].map((s) => (
          <div key={s.k} className="border-r border-line-700 p-4 last:border-r-0">
            <dt className="slug text-fg-400">{s.k}</dt>
            <dd className="mt-1 display-md text-fg-100">{q.isLoading ? <Skeleton className="h-8 w-16" /> : s.v}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Filter decisions"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: `ALL ${stats.total}` },
                ...ORDER.filter((k) => stats.byStatus[k] > 0 || k === "executed").map((k) => ({ value: k, label: `${TRADE_STATUS[k].label.split(" · ")[0]} ${stats.byStatus[k]}` })),
              ]}
            />
            {chains.length > 1 && (
              <label className="inline-flex h-8 items-center gap-2 rounded-[var(--radius-sm)] border border-line-600 px-2 slug text-fg-400">
                Chain
                <select value={chain} onChange={(e) => setChain(e.target.value)} className="bg-transparent data-sm text-fg-100">
                  <option value="all">all</option>
                  {chains.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {q.isLoading &&
            Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-32 w-full rounded-[var(--radius-md)]" />)}
          {q.data && shown.length === 0 && (
            <div className="rounded-[var(--radius-md)] border border-line-700 bg-ink-850 px-5">
              <EmptyState
                title={trades.length ? "No decisions match this filter." : "The desk hasn't acted yet."}
                body={trades.length ? undefined : "It sizes before the root event and re-decides on every resolution. Each decision, including an abstain, is posted to the chain's topic as a `trade` message."}
              />
            </div>
          )}
          {shown.map((t, i) => (
            <TradeCard key={`${t.topicId}-${t.seq}`} trade={t} topicId={t.topicId} chainId={t.chainId} chainTitle={t.chainTitle} emphasis={i === 0} />
          ))}
        </div>
        <Panel title="P(node) at decision, by action">
          <svg viewBox="0 0 300 160" width="100%" role="img" aria-label="Histogram of decision probability by action">
            {bins.map((b, i) => {
              const x = 10 + i * 28;
              let y = 140;
              return (
                <g key={i}>
                  {(["abstain", "sell", "buy"] as const).map((k) => {
                    const h = (b[k] / maxBin) * 120;
                    y -= h;
                    return <rect key={k} x={x} y={y} width={22} height={h} fill={k === "buy" ? "var(--color-yes-400)" : k === "sell" ? "var(--color-no-400)" : "var(--color-fg-500)"} />;
                  })}
                  <text x={x + 11} y={154} textAnchor="middle" fill="var(--color-fg-500)" style={{ font: "9px var(--font-mono)" }}>
                    {(i / 10).toFixed(1)}
                  </text>
                </g>
              );
            })}
            <line x1={8} x2={292} y1={140} y2={140} stroke="var(--color-line-600)" />
          </svg>
          <div className="mt-2 flex gap-4 micro text-fg-400">
            <span className="inline-flex items-center gap-1"><span className="size-2 bg-yes-400" /> buy</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 bg-no-400" /> sell</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 bg-fg-500" /> abstain</span>
          </div>
          <p className="mt-3 body-sm text-fg-400">Only the registered trader account&apos;s messages are shown. Executed swaps carry a Hedera transaction id; trades above the single-signer limit wait as scheduled transactions for a co-signer. Dry runs are quoted and sized but never sent. The dashboard never signs.</p>
        </Panel>
      </div>
    </div>
  );
}
