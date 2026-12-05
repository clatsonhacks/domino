"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Account } from "@/components/dk/Account";
import { useAgentUI } from "@/components/dk/agentStore";
import { Facts, PageHead, Pill } from "@/components/dk/Page";
import { callAgentTool, shortAddr, useAccount, useAgentKey } from "@/lib/markets";

const n = (s: string | undefined) => Number(s ?? 0);

export default function PortfolioPage() {
  const key = useAgentKey((s) => s.key);
  const ask = useAgentUI((s) => s.ask);
  const { data, isLoading, error } = useAccount();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const value = data?.positions.reduce((a, p) => a + p.holdings.reduce((b, h) => b + n(h.value), 0), 0) ?? 0;
  const spent = n(data?.today.spent);
  const daily = n(data?.limits.daily);

  const cancel = async (rule: string) => {
    setBusy(rule);
    await callAgentTool("cancel_rule", { rule }, key);
    setBusy(null);
    void qc.invalidateQueries({ queryKey: ["account"] });
  };

  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="portfolio"
          title="What you hold,"
          accent="and what the agent may do."
          lede="Your agent account on Hedera testnet: balance, every position across linked markets, today's spending against your limits, and the rules the agent will act on while you are away."
          authority={data ? `account ${shortAddr(data.address)}` : undefined}
        />
        <Facts
          items={[
            ["Balance", data ? `${n(data.tUSDC).toFixed(2)} tUSDC` : "—"],
            ["Positions value", data ? `${value.toFixed(2)} tUSDC` : "—"],
            ["Spent today", data ? `${spent.toFixed(2)} / ${daily.toFixed(0)}` : "—"],
            ["Open rules", data ? String(data.rules.length) : "—"],
          ]}
        />

        {!key ? (
          <div className="dk-grid2">
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">no account connected</span>
              </div>
              <p className="dk-card__body">
                Connect your Domino key, or create a test account. It comes with test tUSDC, a 25 per trade and 100 per day limit, and its own address on Hedera.
              </p>
            </div>
            <div className="dk-card">
              <Account />
            </div>
          </div>
        ) : (
          <div className="dk-grid2">
            <div className="dk-stack">
              <div className="dk-card">
                <div className="dk-card__head">
                  <span className="dk-card__label">positions</span>
                  <span className="dk-card__meta">{isLoading ? "reading hedera…" : `${data?.positions.length ?? 0} markets`}</span>
                </div>
                {error && <p className="dk-warn">{error.message}</p>}
                {data && data.positions.length === 0 && (
                  <p className="dk-card__body">
                    Nothing held yet. Pick a <Link href="/markets" className="dk-link">market</Link>, or ask the agent to buy for you.
                  </p>
                )}
                {data && data.positions.length > 0 && (
                  <table className="dk-table">
                    <thead>
                      <tr>
                        <th>market</th>
                        <th>outcome path</th>
                        <th className="is-num">shares</th>
                        <th className="is-num">value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.positions.flatMap((p) =>
                        p.holdings.map((h, i) => (
                          <tr key={p.market + h.path}>
                            <td>
                              {i === 0 && (
                                <Link href={`/markets/${p.market}`} className="dk-link">
                                  {p.title}
                                </Link>
                              )}
                              {i === 0 && (
                                <div style={{ marginTop: 6 }}>
                                  <Pill tone={p.status === "Open" ? "live" : p.status === "Settled" ? "good" : "quiet"}>{p.status.toLowerCase()}</Pill>
                                </div>
                              )}
                            </td>
                            <td className="dk-mono" style={{ fontSize: 11 }}>
                              {h.path.split(", ").map((s) => (
                                <span key={s} className={s.endsWith("=yes") ? "dk-gain" : "dk-loss"} style={{ marginRight: 8 }}>
                                  {s.replace("=", " ")}
                                </span>
                              ))}
                            </td>
                            <td className="is-num">{n(h.shares).toFixed(2)}</td>
                            <td className="is-num">{n(h.value).toFixed(2)}</td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="dk-card">
                <div className="dk-card__head">
                  <span className="dk-card__label">rules</span>
                  <span className="dk-card__meta">the agent acts on these every minute</span>
                </div>
                {data && data.rules.length === 0 && (
                  <p className="dk-card__body">
                    No rules. Try{" "}
                    <button className="dk-link" onClick={() => ask("Sell my position if the first event drops below 20%")}>
                      “sell if the first event drops below 20%”
                    </button>
                    .
                  </p>
                )}
                {data?.rules.map((r) => (
                  <div key={r.id} className="dk-kv" style={{ alignItems: "center" }}>
                    <span>
                      <Pill tone={r.kind === "take_profit" ? "good" : "bad"}>{r.kind.replace("_", " ")}</Pill>{" "}
                      <span style={{ marginLeft: 8 }}>at {Math.round(r.price * 100)}% · {shortAddr(r.market)}</span>
                    </span>
                    <button className="dk-btn is-ghost is-sm" disabled={busy === r.id} onClick={() => void cancel(r.id)}>
                      {busy === r.id ? "…" : "Cancel"}
                    </button>
                  </div>
                ))}
                {data?.recentRuleResults && data.recentRuleResults.length > 0 && (
                  <>
                    <div className="dk-card__label" style={{ marginTop: 18, marginBottom: 6 }}>
                      fired
                    </div>
                    {data.recentRuleResults.map((r) => (
                      <div key={r.rule} className="dk-kv">
                        <span>{r.kind.replace("_", " ")}</span>
                        <span>
                          {r.result} · {new Date(r.firedAt).toISOString().slice(5, 16).replace("T", " ")} UTC
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            <div className="dk-stack">
              <div className="dk-card">
                <div className="dk-card__head">
                  <span className="dk-card__label">limits</span>
                  <span className="dk-card__meta">{data?.limits.killed ? "kill switch on" : "active"}</span>
                </div>
                <div className="dk-kv">
                  <span>Per trade</span>
                  <span>{data?.limits.perTrade ?? "—"} tUSDC</span>
                </div>
                <div className="dk-kv">
                  <span>Per day</span>
                  <span>{data?.limits.daily ?? "—"} tUSDC</span>
                </div>
                <div className="dk-kv">
                  <span>Markets</span>
                  <span>{data?.limits.allowedMarkets === "all" ? "all" : `${data?.limits.allowedMarkets.length ?? 0} allowed`}</span>
                </div>
                <div className="dk-kv">
                  <span>Launched today</span>
                  <span>{data?.today.launches ?? 0}</span>
                </div>
                <div className="dk-bar is-yes" style={{ marginTop: 14 }}>
                  <div className="dk-bar__track">
                    <div className="dk-bar__fill" style={{ width: `${daily ? Math.min(100, (spent / daily) * 100) : 0}%` }} />
                  </div>
                </div>
                <p className="dk-card__foot">The agent refuses anything over these, whoever asks: this window, Claude, or ChatGPT.</p>
              </div>
              <div className="dk-card">
                <Account />
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
