"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, InlineBanner, PageHeader, Panel, SkeletonRows } from "@/components/shell/Panel";
import { StatusTag } from "@/components/primitives/StatusTag";
import { cn } from "@/lib/cn";
import { callAgentTool, pct, shortAddr, useAgentKey, useMarket, type MarketDetail, type MarketEvent } from "@/lib/markets";

type Pick3 = "yes" | "no" | "any";

function EventTile({ e, i }: { e: MarketEvent; i: number }) {
  const tone = e.resolved === "happened" ? "border-yes-400 bg-yes-900" : e.resolved === "did not happen" ? "border-no-400 bg-no-900" : "border-line-600 bg-ink-800";
  return (
    <div className={cn("flex min-w-[180px] flex-1 flex-col gap-2 rounded-[var(--radius-tile)] border p-4", tone)}>
      <span className="slug text-fg-500">event {i + 1}</span>
      <span className="body-sm text-fg-100">{e.label}</span>
      <span className="font-display text-[34px] leading-none text-fg-100">{e.resolved ? (e.resolved === "happened" ? "Yes" : "No") : pct(e.probability)}</span>
      <span className="slug text-fg-400">{e.resolved ? e.resolved : "market probability"}</span>
    </div>
  );
}

function Explanation({ x, events }: { x: MarketDetail["explanation"]; events: MarketEvent[] }) {
  if (!x) return <p className="body-sm text-fg-400">No forecast recorded for this chain.</p>;
  if ("note" in x) return <p className="body-sm text-fg-400">{x.note}</p>;
  const label = (id: string) => events.find((e) => e.id === id)?.label ?? id;
  return (
    <div className="flex flex-col gap-4">
      {x.consensus && (
        <div className="flex flex-col gap-2">
          <p className="slug text-fg-400">What the agents forecast (consensus vs statistical baseline)</p>
          <div className="body-sm text-fg-300">
            <span className="text-fg-100">{label(x.consensus.first.event)}</span>: {x.consensus.first.probability}%
            {x.baseline && <span className="text-fg-500"> (baseline {x.baseline.first.probability}%)</span>}
          </div>
          {x.consensus.links.map((l) => {
            const b = x.baseline?.links.find((k) => k.event === l.event);
            return (
              <div key={l.event} className="body-sm text-fg-300">
                <span className="text-fg-100">{label(l.event)}</span>: {l.ifPreviousHappened}% if the previous event happens, {l.ifItDidNot}% if not
                {b && (
                  <span className="text-fg-500">
                    {" "}
                    (baseline {b.ifPreviousHappened}% / {b.ifItDidNot}%)
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
      {x.critic && (
        <div>
          <p className="slug mb-1 text-fg-400">Critic</p>
          <p className="body-sm text-fg-300">{x.critic}</p>
        </div>
      )}
    </div>
  );
}

function TradeTicket({ m, onTraded }: { m: MarketDetail; onTraded(): void }) {
  const key = useAgentKey((s) => s.key);
  const [picks, setPicks] = useState<Record<string, Pick3>>(() => Object.fromEntries(m.events.map((e, i) => [e.id, i === m.events.length - 1 ? "yes" : "any"])));
  const [shares, setShares] = useState("2");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const open = m.status === "Open";
  const event = Object.fromEntries(Object.entries(picks).filter(([, v]) => v !== "any").map(([k, v]) => [k, v === "yes"]));
  const n = Number(shares);
  const valid = Object.keys(event).length > 0 && n > 0;

  const run = async (name: "quote" | "buy" | "sell") => {
    setBusy(true);
    setMsg(null);
    const input = name === "quote" ? { market: m.market, event, side: "buy", shares: n } : { market: m.market, event, shares: n };
    const r = await callAgentTool<Record<string, unknown>>(name, input, key);
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.error });
    if (name === "quote") {
      const q = r.result as { probabilityNow: number; cost: string; fee: string; payoutIfItHappens: number };
      return setMsg({ tone: "info", text: `Now ${q.probabilityNow}%. ${n} shares cost ${q.cost} tUSDC (fee ${q.fee}) and pay ${q.payoutIfItHappens} tUSDC if it happens.` });
    }
    setMsg({ tone: "info", text: String((r.result as { done: string }).done) });
    onTraded();
  };

  return (
    <Panel title="Trade" slugRight={<span>via your agent account</span>}>
      {!open && <p className="mb-3 body-sm text-fg-400">This market is {m.status.toLowerCase()}; trading is closed.</p>}
      <div className="flex flex-col gap-2">
        {m.events.map((e) => (
          <div key={e.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate body-sm text-fg-300">{e.label}</span>
            <div className="flex shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-line-600" role="radiogroup" aria-label={e.label}>
              {(["yes", "no", "any"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={picks[e.id] === v}
                  disabled={!open || e.resolved !== null}
                  onClick={() => setPicks((p) => ({ ...p, [e.id]: v }))}
                  className={cn(
                    "h-7 px-2.5 slug disabled:opacity-40",
                    picks[e.id] === v ? (v === "yes" ? "bg-yes-400 text-ink-900" : v === "no" ? "bg-no-400 text-ink-900" : "bg-ink-750 text-fg-100") : "text-fg-400 hover:bg-ink-800",
                  )}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 body-sm text-fg-500">
        {valid ? "You are betting that " + Object.entries(event).map(([k, v]) => `${m.events.find((e) => e.id === k)?.label} → ${v ? "yes" : "no"}`).join(" AND ") : "Pick at least one outcome."}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 slug text-fg-400">
          shares
          <input
            value={shares}
            onChange={(e) => setShares(e.target.value.replace(/[^0-9.]/g, ""))}
            inputMode="decimal"
            className="h-8 w-20 rounded-[var(--radius-sm)] border border-line-600 bg-ink-900 px-2 font-mono text-[13px] text-fg-100"
          />
        </label>
        <Button onClick={() => run("quote")} disabled={!open || !valid || busy}>
          Quote
        </Button>
        <Button variant="amber" onClick={() => run("buy")} disabled={!open || !valid || busy || !key} title={key ? undefined : "Connect an agent account first"}>
          Buy
        </Button>
        <Button onClick={() => run("sell")} disabled={!open || !valid || busy || !key}>
          Sell
        </Button>
      </div>
      {!key && <p className="mt-2 body-sm text-fg-500">To trade, open the agent window (bottom right) and connect or create an agent account.</p>}
      {msg && (
        <div className="mt-3">
          <InlineBanner tone={msg.tone}>{msg.text}</InlineBanner>
        </div>
      )}
    </Panel>
  );
}

export function MarketScreen({ address }: { address: string }) {
  const { data: m, error, isLoading } = useMarket(address);
  const qc = useQueryClient();
  if (isLoading) return <SkeletonRows rows={8} />;
  if (error || !m) return <InlineBanner tone="error">{error?.message ?? "market not found"}</InlineBanner>;
  const top = [...m.paths].sort((a, b) => b.probability - a.probability);
  return (
    <>
      <PageHeader
        slug={
          <>
            <Link href="/markets" className="hover:text-fg-100">
              Markets
            </Link>
            <span>/</span>
            <span>{m.network === "hedera-testnet" ? "Hedera testnet" : "Base Sepolia"}</span>
            <a href={m.url} target="_blank" rel="noreferrer" className="text-fg-300 underline-offset-2 hover:underline">
              {shortAddr(m.market)}
            </a>
          </>
        }
        title={m.title ?? m.chainId}
        actions={<StatusTag tone={m.status === "Open" ? "amber" : m.status === "Settled" ? "yes" : "no"} filled={m.status !== "Open"}>{m.status}</StatusTag>}
      >
        One market maker prices every path below. When an event resolves on Hedera, the paths it rules out drop to zero and
        the rest reprice. Liquidity {m.liquidity_b} tUSDC, fee {m.feePercent}%, the creator&apos;s worst-case loss {m.makerWorstCaseLoss} tUSDC.
      </PageHeader>

      <div className="mb-6 flex flex-wrap items-stretch gap-3">
        {m.events.map((e, i) => (
          <div key={e.id} className="flex flex-1 items-center gap-3">
            <EventTile e={e} i={i} />
            {i < m.events.length - 1 && <span className="hidden text-fg-500 md:block">→</span>}
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="flex flex-col gap-4">
          <Panel title="Every path through the chain">
            <div className="flex flex-col gap-2">
              {top.map((p) => (
                <div key={p.path} className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg-300">{p.path.replaceAll("=yes", " ✓").replaceAll("=no", " ✗")}</span>
                  <div className="h-1.5 w-40 overflow-hidden rounded-full bg-ink-750">
                    <div className="h-full bg-bone-200" style={{ width: `${Math.max(1, p.probability)}%` }} />
                  </div>
                  <span className="w-14 text-right font-mono text-[13px] text-fg-100">{pct(p.probability)}</span>
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="Why it is priced here">
            <Explanation x={m.explanation} events={m.events} />
          </Panel>
        </div>
        <TradeTicket m={m} onTraded={() => void qc.invalidateQueries({ queryKey: ["market", address] })} />
      </div>
    </>
  );
}
