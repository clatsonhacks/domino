"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAccount, useAgentKey } from "@/lib/markets";
import { Account, defaultName } from "./Account";
import { useAgentUI } from "./agentStore";
import { Composer, Thread } from "./Chat";
import { Listening } from "./Listening";
import { IStar, IX } from "./Icons";
import { useAgentChat } from "./useAgentChat";

const SUGGEST = ["I want to invest in SOL", "Is gold a good bet this week?", "What is the news telling you?"];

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
              onReply={(t) => void chat.send(t)}
              intro={
                <div className="dk-msg is-bot">
                  <div className="dk-msg__who">domino agent</div>
                  Tell me what you want to invest in. I work out which events drive it, read the news, and suggest a move. I ask before I trade.
                  <div className="dk-steps" style={{ marginTop: 14 }}>
                    {SUGGEST.map((s) => (
                      <button key={s} className="dk-chip" onClick={() => void chat.send(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                  <div style={{ marginTop: 16 }}>
                    <Listening onAsk={(t) => void chat.send(t)} limit={2} />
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
