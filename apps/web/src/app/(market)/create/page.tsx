"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { useAgentUI } from "@/components/dk/agentStore";
import { Composer, Thread } from "@/components/dk/Chat";
import { ChainGraph } from "@/components/dk/ChainGraph";
import { Facts, PageHead } from "@/components/dk/Page";
import { useAgentChat, type Step } from "@/components/dk/useAgentChat";
import { apiGet } from "@/lib/api";
import { callAgentTool, useAgentKey, useMarkets } from "@/lib/markets";

const SYMBOLS = [
  ["Crypto.ETH/USD", "ETH / USD"],
  ["Crypto.BTC/USD", "BTC / USD"],
  ["Crypto.SOL/USD", "SOL / USD"],
  ["Metal.XAU/USD", "Gold"],
  ["FX.USD/JPY", "USD / JPY"],
  ["FX.EUR/USD", "EUR / USD"],
] as const;

interface Target {
  symbol: (typeof SYMBOLS)[number][0];
  direction: "up" | "down";
  thresholdPct: number;
  start: string;
  minutes: 30 | 60 | 120 | 240;
}
interface Draft {
  spec: { id: string; title: string; commitDeadline: string; nodes?: { id: string; label: string; parent: string | null; window: { start: string; end: string } }[] };
  chain: string;
  links: { from: string; to: string; ifFromHappened: number; otherwise: number; samples: [number, number]; z: number; supported: boolean }[];
  notes: string[];
}
interface Launch {
  chainId: string;
  topic: string;
  topicUrl: string;
}

function defaultTarget(): Target {
  const h = new Date();
  h.setUTCMinutes(0, 0, 0);
  h.setUTCHours(h.getUTCHours() + 3);
  return { symbol: "Crypto.ETH/USD", direction: "down", thresholdPct: 1, start: h.toISOString().slice(0, 16), minutes: 60 };
}

const STAGES = [
  ["Target", "The one event you care about.", "you"],
  ["Linked", "Earlier events that drive it, kept only if history supports the link.", "builder"],
  ["Locked", "The market's events and rules are registered on a Hedera topic; they can never change.", "hedera"],
  ["Forecast", "Four AI specialists and a critic forecast every link, sealed before the deadline.", "agents"],
  ["Live", "The market opens at their forecast, about an hour before the first event.", "market"],
  ["Settled", "Each event resolves from Pyth; the market settles itself.", "oracle"],
] as const;

export default function CreatePage() {
  const key = useAgentKey((s) => s.key);
  const setAgentOpen = useAgentUI((s) => s.setOpen);
  const [target, setTarget] = useState<Target>(defaultTarget);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [launch, setLaunch] = useState<Launch | null>(null);
  const [liquidity, setLiquidity] = useState(10);
  const [busy, setBusy] = useState<"draft" | "launch" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // The chat drives the same pipeline: a draft or launch done by the agent shows up here.
  const onSteps = (steps: Step[]) => {
    for (const s of steps) {
      if (!s.ok) continue;
      if (s.tool === "draft_chain") {
        setDraft(s.output as Draft);
        setLaunch(null);
      }
      if (s.tool === "launch_market") setLaunch(s.output as Launch);
    }
  };
  const chat = useAgentChat("create", onSteps);
  const markets = useMarkets();
  const live = launch ? markets.data?.find((m) => m.view.chainId === launch.chainId) : undefined;
  const chainView = useQuery<{ agents: unknown[] }>({
    queryKey: ["create-chain", launch?.chainId],
    enabled: !!launch && !live,
    queryFn: ({ signal }) => apiGet(`/api/chains/${encodeURIComponent(launch!.chainId)}`, signal),
    refetchInterval: 20_000,
  });
  const forecasted = (chainView.data?.agents.length ?? 0) > 0 || !!live;
  const reached = live?.view.status === "Settled" ? 6 : live ? 5 : forecasted ? 4 : launch ? 3 : draft ? 2 : 1;

  const set = <K extends keyof Target>(k: K, v: Target[K]) => {
    setTarget((t) => ({ ...t, [k]: v }));
    setDraft(null);
    setLaunch(null);
  };
  const runDraft = async () => {
    setBusy("draft");
    setErr(null);
    const r = await callAgentTool<Draft>("draft_chain", { ...target, start: `${target.start}:00Z` }, key);
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    setDraft(r.result);
    setLaunch(null);
  };
  const runLaunch = async () => {
    if (!draft) return;
    if (!key) return setAgentOpen(true);
    setBusy("launch");
    setErr(null);
    const r = await callAgentTool<Launch>("launch_market", { spec: draft.spec, liquidity }, key);
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    setLaunch(r.result);
  };

  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="new market"
          title="Say it once."
          accent="Get the whole market."
          lede="Name the event you care about. The builder finds the earlier events that drive it in ten days of Pyth history, keeps only the links that really hold, and registers the market's rules on Hedera. The AI forecasters price every link and the market opens at their forecast."
        />
        <Facts
          items={[
            ["Readable feeds", "6"],
            ["Events per market", "≤ 6"],
            ["Link must clear", "z ≥ 2.5"],
            ["Who launches", "You"],
          ]}
        />

        <div className="dk-card" style={{ marginBottom: 22 }}>
          <div className="dk-card__head">
            <span className="dk-card__label">check it first</span>
            <span className="dk-card__meta">reads history · writes nothing</span>
          </div>
          <p className="dk-card__body" style={{ marginBottom: 16 }}>
            The event, on its own. This only shows the chain it would turn into and how strong each link is; nothing is registered until you launch.
          </p>
          <div className="dk-formrow" style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 0.8fr 1.2fr 0.9fr auto", gap: 10, alignItems: "end" }}>
            <label>
              <span className="dk-ticket__label">market</span>
              <select className="dk-select" style={{ margin: 0 }} value={target.symbol} onChange={(e) => set("symbol", e.target.value as Target["symbol"])}>
                {SYMBOLS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="dk-ticket__label">moves</span>
              <div className="dk-ticket__sides" style={{ margin: 0 }}>
                <button className={`dk-ticket__side${target.direction === "up" ? " is-on" : ""}`} onClick={() => set("direction", "up")}>
                  up
                </button>
                <button className={`dk-ticket__side is-no${target.direction === "down" ? " is-on" : ""}`} onClick={() => set("direction", "down")}>
                  down
                </button>
              </div>
            </label>
            <label>
              <span className="dk-ticket__label">by at least %</span>
              <input className="dk-input" style={{ margin: 0 }} type="number" step="0.1" min="0.05" value={target.thresholdPct} onChange={(e) => set("thresholdPct", Number(e.target.value))} />
            </label>
            <label>
              <span className="dk-ticket__label">starting (utc)</span>
              <input className="dk-input" style={{ margin: 0 }} type="datetime-local" step={3600} value={target.start} onChange={(e) => set("start", e.target.value)} />
            </label>
            <label>
              <span className="dk-ticket__label">over</span>
              <select className="dk-select" style={{ margin: 0 }} value={target.minutes} onChange={(e) => set("minutes", Number(e.target.value) as Target["minutes"])}>
                {[30, 60, 120, 240].map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
            </label>
            <button className="dk-btn" onClick={runDraft} disabled={busy !== null}>
              {busy === "draft" ? "Reading…" : "Find the events"}
            </button>
          </div>
          {err && <p className="dk-warn">{err}</p>}
        </div>

        {draft?.spec.nodes && (
          <div className="dk-card" style={{ marginBottom: 22 }}>
            <div className="dk-card__head">
              <span className="dk-card__label">the events it linked</span>
              <span className="dk-card__meta">links from 10 days of pyth history · not registered yet</span>
            </div>
            <ChainGraph
              nodes={draft.spec.nodes.map((n) => ({ id: n.id, label: n.label, parent: n.parent, window: n.window }))}
              links={Object.fromEntries(
                draft.links.map((l) => {
                  const to = draft.spec.nodes!.find((n) => n.label === l.to);
                  return [to?.id ?? l.to, { yes: l.ifFromHappened, no: l.otherwise, weak: !l.supported, note: `z ${l.z} · n ${l.samples[0]}` }];
                }),
              )}
            />
            <p className="dk-card__foot">Tiles have no price yet: the AI forecasters set the opening odds after launch. A striped rail is a weak link; history does not clearly back it.</p>
          </div>
        )}

        <div className="dk-grid2">
          <div className="dk-stack">
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">build</span>
                <span className="dk-card__meta">6 steps · {reached - 1 >= 0 ? reached - 1 : 0} done</span>
              </div>
              {STAGES.map(([t, d, tag], i) => {
                const n = i + 1;
                const cls = n < reached ? " is-done" : n === reached ? " is-running" : " is-pending";
                return (
                  <div key={t} className={`dk-stage${cls}`}>
                    <span className="dk-stage__n">{String(n).padStart(2, "0")}</span>
                    <span className="dk-stage__rail">
                      <span className="dk-stage__mark" />
                    </span>
                    <div>
                      <div className="dk-stage__top">
                        <span className="dk-stage__label">{t}</span>
                        <span className="dk-stage__tag">{tag}</span>
                      </div>
                      <p className="dk-stage__detail">
                        {n === 1 && draft ? draft.spec.title : n === 2 && draft ? draft.chain : n === 3 && launch ? `Topic ${launch.topic}` : d}
                      </p>
                      {n === 2 && draft && (
                        <div style={{ marginTop: 10 }}>
                          {draft.links.map((l) => (
                            <div key={l.from + l.to} className="dk-kv" style={{ alignItems: "center" }}>
                              <span style={{ fontSize: 13 }}>
                                {l.from} → {l.to}
                              </span>
                              <span>
                                <b className="dk-gain" style={{ fontWeight: 400 }}>
                                  {l.ifFromHappened}%
                                </b>{" "}
                                vs {l.otherwise}% · n {l.samples[0]}/{l.samples[1]} · z {l.z}{" "}
                                <span className={`dk-pill ${l.supported ? "is-good" : "is-bad"}`} style={{ marginLeft: 6 }}>
                                  <i aria-hidden />
                                  {l.supported ? "holds" : "weak"}
                                </span>
                              </span>
                            </div>
                          ))}
                          {draft.notes.map((x) => (
                            <p key={x} className="dk-note">
                              {x}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {draft && (
              <div className="dk-card">
                <div className="dk-card__head">
                  <span className="dk-card__label">launch</span>
                  <span className="dk-card__meta">{launch ? "on hedera" : "ready"}</span>
                </div>
                {!launch ? (
                  <div className="dk-formrow" style={{ display: "grid", gridTemplateColumns: "180px 1fr", gap: 12, alignItems: "end" }}>
                    <label>
                      <span className="dk-ticket__label">liquidity (USDC)</span>
                      <input className="dk-input" style={{ margin: 0 }} type="number" min={1} max={100} value={liquidity} onChange={(e) => setLiquidity(Number(e.target.value))} />
                    </label>
                    <button className="dk-btn is-block" onClick={runLaunch} disabled={busy !== null}>
                      {busy === "launch" ? "Registering on Hedera…" : key ? "Launch on Hedera" : "Connect an agent account to launch"}
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                    <a className="dk-pill is-link" href={launch.topicUrl} target="_blank" rel="noreferrer">
                      topic {launch.topic} ↗
                    </a>
                    {live ? (
                      <Link className="dk-btn" href={`/markets/${live.address}`}>
                        Open the market
                      </Link>
                    ) : (
                      <span className="dk-mono dk-muted" style={{ fontSize: 11 }}>
                        opens about an hour before {new Date(draft.spec.commitDeadline).toISOString().slice(11, 16)} UTC
                      </span>
                    )}
                  </div>
                )}
                <p className="dk-card__foot">1% of every trade goes to you as the creator. Each event settles from Pyth prices; a stale print voids the market and everyone is refunded.</p>
              </div>
            )}
          </div>

          <div className="dk-card" style={{ position: "sticky", top: 110, display: "flex", flexDirection: "column", maxHeight: "calc(100vh - 140px)" }}>
            <div className="dk-card__head">
              <span className="dk-card__label">propose</span>
              <span className="dk-card__meta">{chat.busy ? "working" : "ready"}</span>
            </div>
            <div style={{ flex: 1, overflowY: "auto", minHeight: 260 }}>
              <Thread
                messages={chat.messages}
                busy={chat.busy}
                intro={
                  <div>
                    <p className="dk-card__body" style={{ marginBottom: 14, fontSize: 13 }}>
                      Or just say it. Name what is measured and when.
                    </p>
                    <div className="dk-stack" style={{ gap: 8 }}>
                      {["Will ETH fall 1% tomorrow at 15:00 UTC?", "Gold up 0.3% on Wednesday 20:00 UTC", "What can I make a market on?"].map((s) => (
                        <button
                          key={s}
                          onClick={() => void chat.send(s)}
                          style={{ textAlign: "left", padding: "12px 14px", borderRadius: 14, boxShadow: "inset 0 0 0 1px var(--hair)", fontSize: 14, lineHeight: 1.4 }}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                }
              />
            </div>
            <div style={{ marginTop: 14 }}>
              <Composer onSend={(t) => void chat.send(t)} busy={chat.busy} placeholder="Describe the event, or what to change" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
