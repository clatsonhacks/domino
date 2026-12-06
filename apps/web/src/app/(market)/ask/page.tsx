"use client";

import { useEffect } from "react";
import { Account } from "@/components/dk/Account";
import { useAgentUI } from "@/components/dk/agentStore";
import { Composer, Thread } from "@/components/dk/Chat";
import { ConnectAI } from "@/components/dk/ConnectAI";
import { Listening } from "@/components/dk/Listening";
import { Facts, PageHead } from "@/components/dk/Page";
import { useAgentChat } from "@/components/dk/useAgentChat";

const SUGGEST = [
  "I want to invest in SOL",
  "Is gold a good bet this week?",
  "What is the news telling you?",
  "I think Arsenal win on Tuesday. What should I do?",
  "Which open market has the biggest edge right now?",
];

const WONT = [
  ["It will not spend past your limits", "Every write is checked against your agent account’s per-trade and daily caps first. Over the limit, it stops and says why."],
  ["It will not trade without saying so", "Before a buy, sell or launch it states what it will do and the quoted cost, unless you already asked for exactly that."],
  ["It will not invent a number", "Every price, probability and balance comes from a tool reading Hedera, never from the model’s memory."],
  ["It will not hide what it did", "Each action is posted to the market’s Hedera topic with the transaction, so anyone can audit it."],
];

export default function AskPage() {
  const chat = useAgentChat();
  const setOpen = useAgentUI((s) => s.setOpen);
  useEffect(() => setOpen(false), [setOpen]);
  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="ask"
          title="Ask in words."
          accent="It acts on Hedera."
          lede="The Domino agent reads every market and the AI forecasters’ reasoning, drafts a market of linked events behind a question, and trades or launches for you from your own agent account, inside limits you set. The same agent answers in Claude and ChatGPT over MCP."
        />
        <Facts
          items={[
            ["Tools", "20"],
            ["Acts from", "your account"],
            ["Limits", "10 / 50 USDC"],
            ["Every action", "on Hedera"],
          ]}
        />
        <div className="dk-grid2">
          <div className="dk-card" style={{ minHeight: 560, display: "flex", flexDirection: "column" }}>
            <div className="dk-card__head">
              <span className="dk-card__label">ask anything</span>
              <span className="dk-card__meta">markets · trades · new markets</span>
            </div>
            <div style={{ flex: 1, overflowY: "auto", maxHeight: 620, paddingRight: 4 }}>
              <Thread
                messages={chat.messages}
                busy={chat.busy}
                onReply={(t) => void chat.send(t)}
                intro={
                  <div>
                    <p className="dk-card__body" style={{ marginBottom: 16 }}>
                      Not a form. Say what you want to invest in. The agent works out which events drive it, reads the odds and the news, and suggests one move with its cost. It asks before it trades, and shows every tool it used.
                    </p>
                    <div className="dk-steps">
                      {SUGGEST.map((s) => (
                        <button key={s} className="dk-chip" onClick={() => void chat.send(s)}>
                          {s}
                        </button>
                      ))}
                    </div>
                    <div style={{ marginTop: 18 }}>
                      <Listening onAsk={(t) => void chat.send(t)} />
                    </div>
                  </div>
                }
              />
            </div>
            <div style={{ marginTop: 18 }}>
              <Composer onSend={(t) => void chat.send(t)} busy={chat.busy} placeholder="Will ETH fall after BTC tonight? Buy 5 shares if it’s under 30%." />
            </div>
          </div>
          <div className="dk-stack">
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">your agent account</span>
                <span className="dk-card__meta">hedera testnet</span>
              </div>
              <Account />
            </div>
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">what it will not do</span>
                <span className="dk-card__meta">by design</span>
              </div>
              <div className="dk-stack" style={{ gap: 10 }}>
                {WONT.map(([t, d]) => (
                  <div key={t} style={{ padding: 16, borderRadius: 16, background: "var(--surface-alt)", boxShadow: "inset 0 0 0 1px var(--hair)" }}>
                    <div style={{ fontSize: 19, fontWeight: 500, letterSpacing: "-0.01em", marginBottom: 6 }}>{t}</div>
                    <p className="dk-card__body" style={{ fontSize: 13 }}>
                      {d}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div style={{ marginTop: 28 }}>
          <ConnectAI />
        </div>
      </div>
    </section>
  );
}
