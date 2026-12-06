"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Account } from "@/components/dk/Account";
import { ConnectAI } from "@/components/dk/ConnectAI";
import { WalletPanel } from "@/components/dk/WalletPanel";
import { useWalletInfo } from "@/lib/wallet";
import { useAgentUI } from "@/components/dk/agentStore";
import { Facts, PageHead, Pill } from "@/components/dk/Page";
import {
  callAgentTool,
  shortAddr,
  useAccount,
  useAgentKey,
} from "@/lib/markets";

const n = (s: string | undefined) => Number(s ?? 0);

export default function PortfolioPage() {
  const key = useAgentKey((s) => s.key);
  const ask = useAgentUI((s) => s.ask);
  const { data, isLoading, error } = useAccount();
  const wallet = useWalletInfo().data;
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const value =
    data?.positions.reduce(
      (a, p) => a + p.holdings.reduce((b, h) => b + n(h.value), 0),
      0,
    ) ?? 0;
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
          lede="Trade from your own wallet: MetaMask on Hedera testnet signs every trade, and Domino never holds your keys. Optionally, give the Domino agent an account of its own with limits, so it can trade for you here, in Claude or in ChatGPT while you are away."
          authority={
            wallet
              ? `wallet ${shortAddr(wallet.address)}`
              : data
                ? `agent ${shortAddr(data.address)}`
                : undefined
          }
        />
        <Facts
          items={[
            ["Wallet", wallet ? `${wallet.usdc.toFixed(2)} USDC` : "—"],
            ["Agent account", data ? `${n(data.usdc).toFixed(2)} USDC` : "—"],
            ["Agent positions", data ? `${value.toFixed(2)} USDC` : "—"],
            [
              "Spent today",
              data ? `${spent.toFixed(2)} / ${daily.toFixed(0)}` : "—",
            ],
          ]}
        />

        {/* Two independent columns, so a short card never leaves a hole beside a tall one. */}
        <div className="dk-grid2" style={{ alignItems: "start" }}>
          <div className="dk-stack">
            <WalletPanel />
            <div className="dk-card__label" style={{ margin: "8px 0 0" }}>
              agent account · optional
            </div>
            {!key ? (
              <div className="dk-card">
                <div className="dk-card__head">
                  <span className="dk-card__label">
                    only if you want the agent to trade for you
                  </span>
                </div>
                <p className="dk-card__body">
                  You do not need this to trade: your wallet is enough. An agent
                  account is a separate Hedera address the Domino agent controls
                  inside your limits (10 USDC per trade, 50 per day), so it can
                  follow rules like “sell if the first event drops below 20%”,
                  or scenarios like “if the dollar falls and gold rises, buy BTC up; sell on breaking news about a tariff delay”,
                  and trade from Claude or ChatGPT. It starts with a little
                  HBAR for gas and some testnet USDC from Domino; send it more USDC to trade bigger.
                </p>
              </div>
            ) : (
              <>
                <div className="dk-card">
                  <div className="dk-card__head">
                    <span className="dk-card__label">positions</span>
                    <span className="dk-card__meta">
                      {isLoading
                        ? "reading hedera…"
                        : `${data?.positions.length ?? 0} markets`}
                    </span>
                  </div>
                  {error && <p className="dk-warn">{error.message}</p>}
                  {data && data.positions.length === 0 && (
                    <p className="dk-card__body">
                      Nothing held yet. Pick a{" "}
                      <Link href="/markets" className="dk-link">
                        market
                      </Link>
                      , or ask the agent to buy for you.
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
                                  <Link
                                    href={`/markets/${p.market}`}
                                    className="dk-link"
                                  >
                                    {p.title}
                                  </Link>
                                )}
                                {i === 0 && (
                                  <div style={{ marginTop: 6 }}>
                                    <Pill
                                      tone={
                                        p.status === "Open"
                                          ? "live"
                                          : p.status === "Settled"
                                            ? "good"
                                            : "quiet"
                                      }
                                    >
                                      {p.status.toLowerCase()}
                                    </Pill>
                                  </div>
                                )}
                              </td>
                              <td className="dk-mono" style={{ fontSize: 11 }}>
                                {h.path.split(", ").map((s) => (
                                  <span
                                    key={s}
                                    className={
                                      s.endsWith("=yes") ? "dk-gain" : "dk-loss"
                                    }
                                    style={{ marginRight: 8 }}
                                  >
                                    {s.replace("=", " ")}
                                  </span>
                                ))}
                              </td>
                              <td className="is-num">
                                {n(h.shares).toFixed(2)}
                              </td>
                              <td className="is-num">
                                {n(h.value).toFixed(2)}
                              </td>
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
                    <span className="dk-card__meta">
                      the agent checks these every 30 seconds
                    </span>
                  </div>
                  {data && data.rules.length === 0 && (
                    <p className="dk-card__body">
                      No rules. Try{" "}
                      <button
                        className="dk-link"
                        onClick={() =>
                          ask(
                            "Sell my position if the first event drops below 20%",
                          )
                        }
                      >
                        “sell if the first event drops below 20%”
                      </button>
                      , or a scenario:{" "}
                      <button
                        className="dk-link"
                        onClick={() =>
                          ask(
                            "If the first event settles YES and the second event's odds go above 50%, buy 2 shares of the last event at up to 40%",
                          )
                        }
                      >
                        “if the first event happens and the second looks likely, buy the last one”
                      </button>
                      .
                    </p>
                  )}
                  {data?.rules.map((r) => (
                    <div
                      key={r.id}
                      className="dk-kv"
                      style={{ alignItems: "center" }}
                    >
                      <span>
                        <Pill tone={r.kind === "take_profit" || r.action === "buy" ? "good" : r.kind === "scenario" && r.action === "alert" ? "quiet" : "bad"}>
                          {r.kind === "scenario" ? `scenario · ${r.action}` : r.kind.replace("_", " ")}
                        </Pill>{" "}
                        <span style={{ marginLeft: 8 }}>
                          {r.kind === "scenario" ? r.will : `at ${Math.round(r.price * 100)}%`} ·{" "}
                          {shortAddr(r.market)}
                        </span>
                        {r.status?.map((w) => (
                          <span key={w} className={w.startsWith("waiting") ? "dk-card__meta" : "dk-gain"} style={{ display: "block", fontSize: 11, marginTop: 4 }}>
                            {w.startsWith("waiting") ? "○ " : "● "}
                            {w.replace(/^waiting: /, "")}
                          </span>
                        ))}
                      </span>
                      <button
                        className="dk-btn is-ghost is-sm"
                        disabled={busy === r.id}
                        onClick={() => void cancel(r.id)}
                      >
                        {busy === r.id ? "…" : "Cancel"}
                      </button>
                    </div>
                  ))}
                  {data?.recentRuleResults &&
                    data.recentRuleResults.length > 0 && (
                      <>
                        <div
                          className="dk-card__label"
                          style={{ marginTop: 18, marginBottom: 6 }}
                        >
                          fired
                        </div>
                        {data.recentRuleResults.map((r) => (
                          <div key={r.rule} className="dk-kv">
                            <span>{r.kind.replace("_", " ")}</span>
                            <span>
                              {r.result} ·{" "}
                              {new Date(r.firedAt)
                                .toISOString()
                                .slice(5, 16)
                                .replace("T", " ")}{" "}
                              UTC
                            </span>
                          </div>
                        ))}
                      </>
                    )}
                </div>
              </>
            )}
          </div>
          <div className="dk-stack">
            <ConnectAI />
            {key && (
              <div className="dk-card">
                <div className="dk-card__head">
                  <span className="dk-card__label">limits</span>
                  <span className="dk-card__meta">
                    {data?.limits.killed ? "kill switch on" : "active"}
                  </span>
                </div>
                <div className="dk-kv">
                  <span>Per trade</span>
                  <span>{data?.limits.perTrade ?? "—"} USDC</span>
                </div>
                <div className="dk-kv">
                  <span>Per day</span>
                  <span>{data?.limits.daily ?? "—"} USDC</span>
                </div>
                <div className="dk-kv">
                  <span>Markets</span>
                  <span>
                    {data?.limits.allowedMarkets === "all"
                      ? "all"
                      : `${data?.limits.allowedMarkets.length ?? 0} allowed`}
                  </span>
                </div>
                <div className="dk-kv">
                  <span>Launched today</span>
                  <span>{data?.today.launches ?? 0}</span>
                </div>
                <div className="dk-bar is-yes" style={{ marginTop: 14 }}>
                  <div className="dk-bar__track">
                    <div
                      className="dk-bar__fill"
                      style={{
                        width: `${daily ? Math.min(100, (spent / daily) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
                <p className="dk-card__foot">
                  The agent refuses anything over these, whoever asks: this
                  window, Claude, or ChatGPT.
                </p>
              </div>
            )}
            <div className="dk-card">
              <Account />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
