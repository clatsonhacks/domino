"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAccount, useAgentKey } from "@/lib/markets";
import { Account, defaultName } from "./Account";
import { useAgentUI } from "./agentStore";
import { Composer, Thread } from "./Chat";
import { IStar, IX } from "./Icons";
import { useAgentChat } from "./useAgentChat";

const SUGGEST = ["What markets are open, and what do the agents expect?", "How is my account doing?", "Draft a market behind ETH falling 1% tomorrow at 15:00 UTC"];

/** The agent, on every page: same tools as MCP, acting only from the user's agent account. */
export function AgentPanel() {
  const { open, setOpen, take, pending } = useAgentUI();
  const chat = useAgentChat();
  const path = usePathname();

  useEffect(() => {
    if (!open) return;
    const p = take();
    if (p) void chat.send(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pending]);

  if (path.startsWith("/ask") || path.startsWith("/create")) return null; // these pages carry the agent themselves
  return (
    <div className="dk dk-float">
      {!open && (
        <button className="dk-fab" onClick={() => setOpen(true)} aria-label="Ask the Domino agent">
          <span className="dk-fab__orb">
            <IStar style={{ width: 16, height: 16 }} />
          </span>
          Ask the agent
        </button>
      )}
      {open && (
        <section className="dk-panel" aria-label="Domino agent">
          <header className="dk-panel__head">
            <span className="dk-fab__orb">
              <IStar style={{ width: 16, height: 16 }} />
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 16 }}>Domino agent</div>
              <div className="dk-mono dk-faint" style={{ fontSize: 10, letterSpacing: "0.08em" }}>
                SAME TOOLS AS MCP · LOGGED ON HEDERA
              </div>
            </div>
            <button className="dk-arrow" style={{ width: 36, height: 36 }} onClick={() => setOpen(false)} aria-label="Close the agent">
              <IX style={{ width: 16, height: 16 }} />
            </button>
          </header>
          <AgentBar />
          <div className="dk-panel__body">
            <Thread
              messages={chat.messages}
              busy={chat.busy}
              intro={
                <div className="dk-msg is-bot">
                  <div className="dk-msg__who">domino agent</div>
                  Ask about any market, have me draft the chain of events behind a question, or tell me to trade for you.
                  <div className="dk-steps" style={{ marginTop: 14 }}>
                    {SUGGEST.map((s) => (
                      <button key={s} className="dk-chip" onClick={() => void chat.send(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              }
            />
          </div>
          <div className="dk-panel__foot">
            <Composer onSend={(t) => void chat.send(t)} busy={chat.busy} placeholder="Ask, or tell the agent what to do" />
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * The agent account, folded to one line above the chat. Opened, it scrolls inside its own area
 * (at most about half the panel), so the conversation and the message box always stay visible.
 */
function AgentBar() {
  const { key, agents } = useAgentKey();
  const { data } = useAccount();
  const [open, setOpen] = useState(!key);
  useEffect(() => {
    if (!key) setOpen(true);
  }, [key]);
  const saved = agents.find((a) => a.key === key);
  const name = data?.name || saved?.name || defaultName(agents.findIndex((a) => a.key === key));
  return (
    <div className={`dk-agentbar${open ? " is-open" : ""}`}>
      <button type="button" className="dk-agentbar__toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {key ? (
          <>
            <span className="dk-agentbar__dot" aria-hidden />
            <span className="dk-agentbar__name">{name}</span>
            {data && <span className="dk-mono dk-faint">· {Number(data.usdc).toFixed(2)} USDC</span>}
          </>
        ) : (
          <span className="dk-agentbar__name">Create an agent to trade</span>
        )}
        <span className="dk-mono dk-faint dk-agentbar__more">{open ? "hide ▴" : "manage ▾"}</span>
      </button>
      {open && (
        <div className="dk-agentbar__body">
          <Account compact />
        </div>
      )}
    </div>
  );
}
