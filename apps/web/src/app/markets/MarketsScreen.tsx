"use client";

import Link from "next/link";
import { EmptyState, InlineBanner, PageHeader, Panel, SkeletonRows } from "@/components/shell/Panel";
import { StatusTag } from "@/components/primitives/StatusTag";
import { pct, shortAddr, useMarkets, type MarketListItem } from "@/lib/markets";

const statusTone = (s: string) => (s === "Open" ? "amber" : s === "Settled" ? "yes" : s === "Cancelled" ? "no" : "neutral") as "amber" | "yes" | "no" | "neutral";

function EventRow({ m, i }: { m: MarketListItem; i: number }) {
  const node = m.chain!.nodes[i]!;
  const p = Number(m.view.nodePrices[i] ?? 0) / 1e16;
  const done = ((m.view.resolvedMask >> i) & 1) === 1;
  const happened = ((m.view.outcomeMask >> i) & 1) === 1;
  return (
    <div className="flex items-center gap-3">
      <span className="w-5 font-mono text-[11px] text-fg-500">{i + 1}</span>
      <span className="min-w-0 flex-1 truncate body-sm text-fg-300">{node.label}</span>
      <div className="h-1.5 w-28 overflow-hidden rounded-full bg-ink-750">
        <div className={done ? (happened ? "h-full bg-yes-400" : "h-full bg-no-400") : "h-full bg-amber-400"} style={{ width: `${Math.max(2, p)}%` }} />
      </div>
      <span className="w-14 text-right font-mono text-[13px] text-fg-100">{done ? (happened ? "YES" : "NO") : pct(p)}</span>
    </div>
  );
}

export function MarketsScreen() {
  const { data, error, isLoading } = useMarkets();
  const markets = (data ?? []).filter((m) => m.chain);
  const open = markets.filter((m) => m.view.status === "Open");
  return (
    <>
      <PageHeader slug={<span>Prediction markets · Hedera testnet</span>} title="Markets">
        Each market is a chain of linked events. One market maker prices every path through the chain, so when an earlier
        event resolves, the later ones reprice at once. Markets open at the AI agents&apos; forecast and resolve from the same
        Hedera records that grade the agents.
      </PageHeader>
      {error && <InlineBanner tone="error">{error.message}</InlineBanner>}
      {isLoading && <SkeletonRows rows={5} />}
      {!isLoading && markets.length === 0 && (
        <EmptyState title="No markets yet" body="Ask the agent to draft a chain behind an event you care about, then launch it." />
      )}
      {open.length === 0 && markets.length > 0 && (
        <div className="mb-4">
          <InlineBanner tone="info">No market is open right now. The next one opens when the agents finish forecasting its chain.</InlineBanner>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {markets.map((m) => (
          <Link key={`${m.network}:${m.address}`} href={`/markets/${m.address}`} className="group block">
            <Panel
              title={m.chain!.title}
              slugRight={
                <>
                  <StatusTag tone={m.network === "hedera-testnet" ? "bone" : "base"}>{m.network === "hedera-testnet" ? "Hedera" : "Base"}</StatusTag>
                  <StatusTag tone={statusTone(m.view.status)} filled={m.view.status !== "Open"}>
                    {m.view.status}
                  </StatusTag>
                </>
              }
              className="transition-colors group-hover:border-fg-500"
            >
              <div className="flex flex-col gap-2.5">
                {m.chain!.nodes.map((_, i) => (
                  <EventRow key={i} m={m} i={i} />
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between slug text-fg-500">
                <span>{shortAddr(m.address)}</span>
                <span>liquidity {(Number(m.view.b) / 1e6).toFixed(0)} tUSDC · fee {m.view.feeBps / 100}%</span>
              </div>
            </Panel>
          </Link>
        ))}
      </div>
    </>
  );
}
