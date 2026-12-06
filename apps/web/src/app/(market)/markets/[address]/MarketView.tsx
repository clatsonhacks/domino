"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAgentUI } from "@/components/dk/agentStore";
import { Facts, PageHead, Pill } from "@/components/dk/Page";
import { ChainGraph } from "@/components/dk/ChainGraph";
import { apiGet } from "@/lib/api";
import { linkFromPaths, type ChainLink, type ChainNode } from "@/lib/chain";
import { callAgentTool, useAgentKey, useMarket, type MarketDetail, type MarketEvent, currencyName, isTestDollar } from "@/lib/markets";
import { connectWallet, signPrepared, txUrl, useWallet } from "@/lib/wallet";

type Side = "yes" | "no";
type Cond = "any" | "yes" | "no";

interface SpecNode {
  id: string;
  label: string;
  parent?: string | null;
  source: {
    kind: string;
    symbol?: string;
    direction?: string;
    threshold?: { unit: string; value: number };
    question?: string;
    news?: { yesIf: string; primary: string[]; minIndependent: number; noByAbsence: boolean; correctionWindowMin: number };
  };
  window: { start: string; end: string };
}
type Spec = { topicId: string; commitDeadline: string; nodes: SpecNode[] } | null;

const utc = (iso: string) => new Date(iso).toISOString().slice(5, 16).replace("T", " ");
const pct = (n: number) => `${n.toFixed(n >= 10 || n === 0 ? 0 : 1)}%`;

function ChainCard({ m, spec, sel, onPick }: { m: MarketDetail; spec: Spec; sel: string; onPick(id: string): void }) {
  const ex = m.explanation && "agents" in m.explanation ? m.explanation : null;
  const nodes: ChainNode[] = m.events.map((e, i) => {
    const sn = spec?.nodes.find((n) => n.id === e.id);
    return { id: e.id, label: e.label, parent: sn ? (sn.parent ?? null) : i === 0 ? null : m.events[i - 1]!.id, prob: e.probability, resolved: e.resolved, window: sn?.window };
  });
  const links: Record<string, ChainLink | undefined> = {};
  for (const n of nodes) {
    if (!n.parent) continue;
    const live = linkFromPaths(m.paths, n.parent, n.id);
    const ai = ex?.consensus?.links.find((l) => l.event === n.id);
    if (live) links[n.id] = { ...live, ai: ai ? { yes: ai.ifPreviousHappened, no: ai.ifItDidNot } : undefined, weak: Math.abs(live.yes - live.no) < 5 };
  }
  return (
    <div className="dk-card" style={{ marginBottom: 22 }}>
      <div className="dk-card__head">
        <span className="dk-card__label">linked events</span>
        <span className="dk-card__meta">tap an event to trade it · links priced live by the market</span>
      </div>
      <ChainGraph nodes={nodes} links={links} selected={sel} onPick={onPick} />
      <p className="dk-card__foot">
        Each rail is a link: the chance of the next event if the one before happens, and if it does not. When an event falls on Hedera its tile tips over, the rail it
        rules out greys out, and the events after it reprice.
      </p>
    </div>
  );
}

function PathsCard({ m }: { m: MarketDetail }) {
  const paths = [...m.paths].sort((a, b) => b.probability - a.probability);
  return (
    <div className="dk-card">
      <div className="dk-card__head">
        <span className="dk-card__label">every path through the chain</span>
        <span className="dk-card__meta">one market maker · {paths.length} paths</span>
      </div>
      {paths.map((p) => (
        <div key={p.path} className="dk-kv" style={{ alignItems: "center" }}>
          <span className="dk-mono" style={{ fontSize: 12, color: "var(--ink-3rd)" }}>
            {p.path.replaceAll("=yes", " ✓").replaceAll("=no", " ✗").replaceAll("_", " ")}
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="dk-bar__track" style={{ width: 150, height: 6 }}>
              <span className="dk-bar__fill" style={{ display: "block", width: `${Math.max(1, p.probability)}%` }} />
            </span>
            {p.probability.toFixed(1)}%
          </span>
        </div>
      ))}
    </div>
  );
}

function Forecasters({ x, events }: { x: MarketDetail["explanation"]; events: MarketEvent[] }) {
  if (!x || "note" in x) return <p className="dk-card__body">{x && "note" in x ? x.note : "No forecast recorded for this chain."}</p>;
  const label = (id: string) => events.find((e) => e.id === id)?.label ?? id;
  return (
    <>
      <p className="dk-card__body" style={{ marginBottom: 12 }}>
        Four AI specialists forecast every link before the deadline, sealed on Hedera; a critic reviewed them. The market opened at their pooled forecast. “History” is the statistical baseline from Pyth prices.
      </p>
      {x.consensus && (
        <dl style={{ margin: 0 }}>
          <div className="dk-kv">
            <dt>{label(x.consensus.first.event)}</dt>
            <dd>
              {x.consensus.first.probability}% <span className="dk-faint">· history {x.baseline?.first.probability}%</span>
            </dd>
          </div>
          {x.consensus.links.map((l) => {
            const b = x.baseline?.links.find((k) => k.event === l.event);
            return (
              <div key={l.event} className="dk-kv">
                <dt>{label(l.event)}</dt>
                <dd>
                  {l.ifPreviousHappened}% if before happens · {l.ifItDidNot}% if not
                  {b && (
                    <span className="dk-faint">
                      {" "}
                      · history {b.ifPreviousHappened}/{b.ifItDidNot}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {x.critic && (
        <div className="dk-card__foot">
          <span className="dk-card__label" style={{ display: "block", marginBottom: 6 }}>
            critic
          </span>
          {x.critic}
        </div>
      )}
      <div style={{ marginTop: 14 }}>
        {x.agents.map((a) => (
          <div key={a.agent} className="dk-kv" style={{ alignItems: "flex-start" }}>
            <span style={{ minWidth: 110 }} className="dk-mono">
              {a.agent}
            </span>
            <span style={{ fontFamily: "var(--f-head)", fontSize: 13, color: "var(--ink-2nd)", textAlign: "left", flex: 1 }}>{a.abstained ? `abstained: ${a.abstained}` : a.summary ?? ""}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function Rules({ spec }: { spec: Spec }) {
  if (!spec) return <p className="dk-card__body">The rules for this market are not on this operator.</p>;
  return (
    <>
      {spec.nodes.map((n, i) => (
        <div key={n.id} style={{ padding: "12px 0", borderTop: i ? "1px solid var(--hair)" : undefined }}>
          <div style={{ fontSize: 15, marginBottom: 4 }}>
            <span className="dk-mono dk-faint" style={{ fontSize: 11, marginRight: 10 }}>
              {String(i + 1).padStart(2, "0")}
            </span>
            {n.label}
          </div>
          <dl style={{ margin: 0 }}>
            <div className="dk-kv">
              <dt>Yes if</dt>
              <dd>
                {n.source.kind === "pyth_move" ? `${n.source.symbol} ${n.source.direction} ≥ ${n.source.threshold?.value}${n.source.threshold?.unit === "pct" ? "%" : ""}` : (n.source.news?.yesIf ?? n.source.question ?? n.source.kind)}
              </dd>
            </div>
            <div className="dk-kv">
              <dt>Window (UTC)</dt>
              <dd>
                {utc(n.window.start)} → {utc(n.window.end).slice(0, 5) === utc(n.window.start).slice(0, 5) ? utc(n.window.end).slice(6) : utc(n.window.end)}
              </dd>
            </div>
            <div className="dk-kv">
              <dt>Read from</dt>
              <dd>
                {n.source.kind === "pyth_move" ? (
                  "pyth signed prices, start and end"
                ) : n.source.news ? (
                  <Link href="/oracle" className="dk-link">
                    news oracle: {n.source.news.primary.length ? `${n.source.news.primary.join(", ")} alone after ${n.source.news.correctionWindowMin} min, or ` : ""}
                    {n.source.news.minIndependent} independent publishers; two models must agree on exact quotes
                    {n.source.news.noByAbsence ? "; NO if nobody reports it by the deadline" : ""}
                  </Link>
                ) : (
                  n.source.kind
                )}
              </dd>
            </div>
          </dl>
        </div>
      ))}
      <div className="dk-card__foot">
        A stale or missing price print voids the market and everyone is refunded; a news event the oracle cannot settle goes to a person, never a guess. Rules locked on Hedera,{" "}
        <a className="dk-accent" href={`https://hashscan.io/testnet/topic/${spec.topicId}`} target="_blank" rel="noreferrer">
          topic {spec.topicId} ↗
        </a>
      </div>
    </>
  );
}

function Activity({ chainId, topicId }: { chainId: string; topicId?: string }) {
  const { data, error } = useQuery<{ timeline: { seq: number; ts: string; type: string; summary: string }[] }>({
    queryKey: ["chain-activity", chainId],
    queryFn: ({ signal }) => apiGet(`/api/chains/${encodeURIComponent(chainId)}`, signal),
    refetchInterval: 15_000,
  });
  if (error) return <p className="dk-warn">{(error as Error).message}</p>;
  const items = [...(data?.timeline ?? [])].reverse().slice(0, 30);
  return (
    <>
      {items.map((t) => (
        <div key={t.seq} className={`dk-stage${t.type === "resolution" || t.type === "action" ? " is-done" : ""}`}>
          <span className="dk-stage__n">#{t.seq}</span>
          <span className="dk-stage__rail">
            <span className="dk-stage__mark" />
          </span>
          <div>
            <div className="dk-stage__top">
              <span className="dk-stage__label" style={{ fontSize: 13.5 }}>
                {t.summary}
              </span>
              <span className="dk-stage__tag">{t.type}</span>
            </div>
            <p className="dk-stage__detail dk-mono" style={{ fontSize: 10.5 }}>
              {new Date(Number(t.ts.split(".")[0]) * 1000).toISOString().slice(11, 19)} UTC
              {topicId && (
                <>
                  {" · "}
                  <a className="dk-accent" href={`https://hashscan.io/testnet/topic/${topicId}`} target="_blank" rel="noreferrer">
                    hashscan ↗
                  </a>
                </>
              )}
            </p>
          </div>
        </div>
      ))}
      {items.length === 0 && <p className="dk-card__body">Nothing yet.</p>}
    </>
  );
}

function Ticket({ m, eventId, setEventId, side, setSide, onTraded }: { m: MarketDetail; eventId: string; setEventId(id: string): void; side: Side; setSide(s: Side): void; onTraded(): void }) {
  const key = useAgentKey((s) => s.key);
  const setOpen = useAgentUI((s) => s.setOpen);
  const idx = m.events.findIndex((e) => e.id === eventId);
  const ev = m.events[idx]!;
  const prev = idx > 0 ? m.events[idx - 1] : undefined;
  const [cond, setCond] = useState<Cond>("any");
  const [shares, setShares] = useState(5);
  const [quote, setQuote] = useState<{ probabilityNow: number; cost: string; fee: string } | null>(null);
  const [state, setState] = useState<{ busy?: boolean; msg?: string; err?: string }>({});
  const open = m.status === "Open" && !ev.resolved;
  const cur = currencyName(m.currency);
  const event = useMemo(() => {
    const e: Record<string, boolean> = { [ev.id]: side === "yes" };
    if (prev && cond !== "any" && !prev.resolved) e[prev.id] = cond === "yes";
    return e;
  }, [ev.id, side, prev, cond]);

  useEffect(() => {
    if (!open || shares <= 0) return setQuote(null);
    let live = true;
    const t = setTimeout(async () => {
      const r = await callAgentTool<{ probabilityNow: number; cost: string; fee: string }>("quote", { market: m.market, event, side: "buy", shares }, key);
      if (live) setQuote(r.ok ? r.result : null);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [m.market, event, shares, open, key]);

  const wallet = useWallet((s) => s.address);
  const [link, setLink] = useState<string | null>(null);
  const buy = async () => {
    setLink(null);
    if (wallet) {
      // your own wallet signs: approve USDC, then buy
      try {
        setState({ busy: true, msg: "confirm in your wallet…" });
        const hashes = await signPrepared("prepare_buy", { market: m.market, event, shares }, (what) => setState({ busy: true, msg: `confirm in your wallet: ${what}` }));
        setState({ msg: `bought ${shares} shares from your wallet` });
        setLink(txUrl(hashes[hashes.length - 1]!));
        onTraded();
      } catch (e) {
        setState({ err: (e as Error).message.split(/\r?\n/)[0] });
      }
      return;
    }
    setState({ busy: true });
    const r = await callAgentTool<{ done: string }>("buy", { market: m.market, event, shares }, key);
    if (!r.ok) return setState({ err: r.error });
    setState({ msg: r.result.done });
    onTraded();
  };

  const openEvents = m.events.filter((e) => !e.resolved);
  return (
    <aside className="dk-ticket">
      <div className="dk-ticket__body">
        <div className="dk-card__head" style={{ marginBottom: 16 }}>
          <span className="dk-card__label">buy</span>
          <span className="dk-card__meta">{wallet ? "your wallet · hedera" : key ? "agent account · hedera" : "hedera testnet"}</span>
        </div>
        <div className="dk-ticket__sides">
          <button className={`dk-ticket__side${side === "yes" ? " is-on" : ""}`} onClick={() => setSide("yes")} disabled={!open}>
            Yes {quote && side === "yes" ? `${quote.probabilityNow.toFixed(0)}¢` : `${ev.probability.toFixed(0)}¢`}
          </button>
          <button className={`dk-ticket__side is-no${side === "no" ? " is-on" : ""}`} onClick={() => setSide("no")} disabled={!open}>
            No {quote && side === "no" ? `${quote.probabilityNow.toFixed(0)}¢` : `${(100 - ev.probability).toFixed(0)}¢`}
          </button>
        </div>
        <label className="dk-ticket__label" htmlFor="tk-event">
          event
        </label>
        <select id="tk-event" className="dk-select" value={ev.id} onChange={(e) => setEventId(e.target.value)} disabled={openEvents.length === 0}>
          {(openEvents.length ? openEvents : [ev]).map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
        {prev && !prev.resolved && (
          <>
            <label className="dk-ticket__label" htmlFor="tk-cond">
              only if the event before
            </label>
            <select id="tk-cond" className="dk-select" value={cond} onChange={(e) => setCond(e.target.value as Cond)} disabled={!open}>
              <option value="any">goes either way</option>
              <option value="yes">happens ({prev.label.split(" (")[0]})</option>
              <option value="no">does not happen</option>
            </select>
          </>
        )}
        <label className="dk-ticket__label" htmlFor="tk-shares">
          shares · 1 share pays 1 {cur} if right
        </label>
        <input id="tk-shares" className="dk-input" type="number" min={1} value={shares} onChange={(e) => setShares(Math.max(0, Number(e.target.value)))} />
        <div className="dk-ticket__quick">
          {[2, 5, 10, 20].map((q) => (
            <button key={q} className={`dk-chip${shares === q ? " is-on" : ""}`} onClick={() => setShares(q)}>
              {q}
            </button>
          ))}
        </div>
        <dl className="dk-ticket__sums">
          <div className="dk-kv">
            <dt>Costs about</dt>
            <dd>{quote ? `${quote.cost} ${cur}` : open ? "…" : "closed"}</dd>
          </div>
          <div className="dk-kv">
            <dt>Fee, 1% to the creator</dt>
            <dd>{quote ? `${quote.fee} ${cur}` : "—"}</dd>
          </div>
          <div className="dk-kv">
            <dt>Pays if right</dt>
            <dd className="dk-gain">{shares.toFixed(2)} {cur}</dd>
          </div>
        </dl>
        {state.err && <p className="dk-warn">{state.err}</p>}
        {state.msg && (
          <p className="dk-ok">
            {state.msg}
            {link && (
              <>
                {" · "}
                <a className="dk-link" href={link} target="_blank" rel="noreferrer">
                  hashscan ↗
                </a>
              </>
            )}
          </p>
        )}
      </div>
      <div className="dk-ticket__foot">
        {!open ? (
          <button className="dk-btn is-block" disabled>
            {ev.resolved ? `This event ${ev.resolved}` : `Market ${m.status.toLowerCase()}`}
          </button>
        ) : wallet || key ? (
          <button className="dk-btn is-block" onClick={buy} disabled={state.busy || !quote}>
            {state.busy ? (wallet ? "Waiting for your wallet…" : "Buying on Hedera…") : `Buy ${side === "yes" ? "yes" : "no"}`}
          </button>
        ) : (
          <>
            <button className="dk-btn is-block" onClick={() => void connectWallet()}>
              Connect MetaMask
            </button>
            <button className="dk-btn is-ghost is-block" style={{ marginTop: 8 }} onClick={() => setOpen(true)}>
              or let the agent trade for you
            </button>
          </>
        )}
        <p className="dk-note">
          {wallet
            ? isTestDollar(m.currency)
              ? "This market pays in test dollars (tUSDC): get 1,000 free a day with “Get 1,000 test dollars” in Portfolio → your wallet. Your wallet signs two transactions: approve, then buy (gas in HBAR)."
              : "Your wallet signs two transactions on Hedera testnet: approve USDC, then buy (gas in HBAR). Domino never holds your keys."
            : key
              ? "Runs from your agent account inside its limits; logged on the market’s Hedera topic."
              : "Trade from MetaMask on Hedera testnet, or hand it to the agent with limits you set."}
        </p>
      </div>
    </aside>
  );
}

export default function MarketView({ address }: { address: string }) {
  const params = useSearchParams();
  const { data: m, error, isLoading } = useMarket(address);
  const qc = useQueryClient();
  const [eventId, setEventId] = useState<string | null>(params.get("event"));
  const [side, setSide] = useState<Side>(params.get("side") === "no" ? "no" : "yes");
  const [tab, setTab] = useState<"forecasters" | "rules" | "activity">("forecasters");

  if (isLoading)
    return (
      <section className="dk-page">
        <div className="dk-container">
          <p className="dk-thinking">reading the market from hedera</p>
        </div>
      </section>
    );
  if (error || !m)
    return (
      <section className="dk-page">
        <div className="dk-container">
          <p className="dk-warn">{error?.message ?? "Market not found."}</p>
        </div>
      </section>
    );
  const firstOpen = m.events.find((e) => !e.resolved)?.id ?? m.events[m.events.length - 1]!.id;
  const sel = eventId && m.events.some((e) => e.id === eventId && !e.resolved) ? eventId : firstOpen;
  const spec = (m as MarketDetail & { spec?: Spec }).spec ?? null;
  const open = m.status === "Open";

  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="market"
          title={m.title}
          lede={
            <>
              {m.events.length} linked events, last one: {m.events[m.events.length - 1]!.label}. One market maker prices every path below; when an event resolves on Hedera the paths it rules out drop to zero and the rest reprice.
            </>
          }
          authority={
            <>
              {m.network === "base-sepolia" ? "base sepolia" : "hedera testnet"} · pays {isTestDollar(m.currency) ? "test dollars (tUSDC)" : "USDC"} ·{" "}
              <a href={m.url} target="_blank" rel="noreferrer" className="dk-accent">
                {m.market.slice(0, 10)}…{m.market.slice(-6)} ↗
              </a>
            </>
          }
        />
        <div className="dk-pills" style={{ margin: "-6px 0 22px" }}>
          <Pill tone={open ? "live" : m.status === "Settled" ? "good" : "bad"}>{m.status}</Pill>
          <Pill tone="quiet">{m.events.length} linked events</Pill>
          {m.category && <Pill tone="quiet">{m.category}</Pill>}
          <Pill tone={isTestDollar(m.currency) ? "quiet" : "good"}>{isTestDollar(m.currency) ? "pays test $" : "pays USDC"}</Pill>
          <Link href={`/chains/${m.chainId}`} className="dk-pill is-link">
            full record on hedera
          </Link>
        </div>
        <Facts
          items={[
            ["Events", String(m.events.length)],
            ["Liquidity", `${m.liquidity_b} ${currencyName(m.currency)}`],
            ["Creator's worst case", `${m.makerWorstCaseLoss} ${currencyName(m.currency)}`],
            ["Fee", `${m.feePercent}%`],
          ]}
        />
        <ChainCard m={m} spec={spec} sel={sel} onPick={setEventId} />
        <div className="dk-grid2">
          <div className="dk-stack">
            <PathsCard m={m} />
            <div>
              <div className="dk-tabs" role="tablist" style={{ marginBottom: 14 }}>
                {(["forecasters", "rules", "activity"] as const).map((t) => (
                  <button key={t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)} role="tab" aria-selected={tab === t}>
                    {t === "forecasters" ? "ai forecasters" : t === "activity" ? "on hedera" : t}
                  </button>
                ))}
              </div>
              <div className="dk-card">
                {tab === "forecasters" && <Forecasters x={m.explanation} events={m.events} />}
                {tab === "rules" && <Rules spec={spec} />}
                {tab === "activity" && <Activity chainId={m.chainId} topicId={spec?.topicId} />}
              </div>
            </div>
          </div>
          <Ticket m={m} eventId={sel} setEventId={setEventId} side={side} setSide={setSide} onTraded={() => void qc.invalidateQueries()} />
        </div>
      </div>
    </section>
  );
}
