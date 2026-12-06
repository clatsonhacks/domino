"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiPost, callAgentTool, shortAddr, useAccount, useAgentKey, type SavedAgent } from "@/lib/markets";

const MCP_URL = (process.env.NEXT_PUBLIC_DOMINO_MCP ?? "http://127.0.0.1:8790/mcp").replace(/\/$/, "");
export const claudeCommand = (key: string) => `claude mcp add --transport http domino ${MCP_URL} --header "Authorization: Bearer ${key}"`;

/** Until the first chat names it, an agent is "Agent 1", "Agent 2"… in the order this browser got them. */
export const defaultName = (i: number) => `Agent ${i >= 0 ? i + 1 : 1}`;

/** A button that copies `text` and says so for a moment. */
export function CopyBtn({ text, label = "Copy", strong }: { text: string; label?: string; strong?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`dk-btn is-sm${strong ? "" : " is-ghost"}`}
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied ✓" : label}
    </button>
  );
}

/** The full key, large and selectable, with one-click copies. Shown right after an agent is created. */
function KeyReveal({ apiKey, address, funding, onDone }: { apiKey: string; address: string; funding: string; onDone(): void }) {
  return (
    <div className="dk-keybox" role="status">
      <div className="dk-keybox__head">
        <span className="dk-card__label">your agent key</span>
        <span className="dk-mono dk-faint" style={{ fontSize: 10.5 }}>{shortAddr(address)} · {funding}</span>
      </div>
      <code className="dk-keybox__key" onClick={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)}>
        {apiKey}
      </code>
      <div className="dk-keybox__row">
        <CopyBtn text={apiKey} label="Copy key" strong />
        <CopyBtn text={claudeCommand(apiKey)} label="Copy Claude Code command" />
      </div>
      <p className="dk-note" style={{ margin: 0 }}>
        Save it somewhere safe: the server keeps only a hash. This browser keeps it too, under <b>Your agents</b>, so you can copy it again here.
      </p>
      <button type="button" className="dk-mono dk-faint" style={{ fontSize: 11, alignSelf: "flex-start" }} onClick={onDone}>
        done, I saved it
      </button>
    </div>
  );
}

/** Every agent this browser knows, newest first: switch, copy a key, or forget one. */
function AgentList({ active }: { active: string | null }) {
  const { agents, setKey, forget } = useAgentKey();
  const others = [...agents].reverse();
  if (others.length === 0) return null;
  return (
    <div className="dk-agents">
      <div className="dk-card__label" style={{ marginBottom: 6 }}>your agents · {agents.length}</div>
      {others.map((a: SavedAgent) => (
        <div key={a.key} className={`dk-agents__row${a.key === active ? " is-on" : ""}`}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="dk-agents__name">
              {a.name || defaultName(agents.indexOf(a))}
              {a.key === active && <span className="dk-mono dk-faint"> · in use</span>}
            </div>
            <div className="dk-agents__purpose">{a.purpose || "No purpose yet: the agent writes one from your first chat."}</div>
            <div className="dk-mono dk-faint" style={{ fontSize: 10.5 }}>
              {a.address ? shortAddr(a.address) : `${a.key.slice(0, 10)}…`}
              {a.createdAt && ` · ${new Date(a.createdAt).toLocaleDateString()}`}
            </div>
          </div>
          <div className="dk-agents__acts">
            {a.key !== active && (
              <button type="button" className="dk-btn is-sm" onClick={() => setKey(a.key)}>
                Use
              </button>
            )}
            <CopyBtn text={a.key} label="Copy key" />
            <button type="button" className="dk-mono dk-faint" style={{ fontSize: 11 }} title="Remove this key from this browser (the agent itself stays on Hedera)" onClick={() => forget(a.key)}>
              forget
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Connect an existing agent key, or create a funded test agent with an optional name and purpose. */
export function Account({ compact }: { compact?: boolean }) {
  const { key, setKey, remember, agents } = useAgentKey();
  const saved = agents.find((a) => a.key === key);
  const { data, refetch } = useAccount();
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<{ apiKey: string; address: string; funding: string } | null>(null);
  const [making, setMaking] = useState(false);
  const [editing, setEditing] = useState(false);

  // Keep the saved list's name, purpose and address in step with the server.
  useEffect(() => {
    if (key && data) remember(key, { address: data.address, name: data.name, purpose: data.purpose, createdAt: data.createdAt });
  }, [key, data, remember]);

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiPost<{ apiKey: string; address: string; funding: string; name: string | null; purpose: string | null; createdAt: string }>("/api/agent/account", {
        label: "dashboard",
        name: name.trim() || undefined,
        purpose: purpose.trim() || undefined,
      });
      setKey(r.apiKey, { address: r.address, name: r.name, purpose: r.purpose, createdAt: r.createdAt });
      setMade({ apiKey: r.apiKey, address: r.address, funding: r.funding });
      setMaking(false);
      setName("");
      setPurpose("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async () => {
    if (!key) return;
    setBusy(true);
    setErr(null);
    const r = await callAgentTool("describe_agent", { name: name.trim() || undefined, purpose: purpose.trim() || undefined }, key);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setEditing(false);
    await qc.invalidateQueries({ queryKey: ["account", key] });
    void refetch();
  };

  const form = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <input className="dk-input" style={{ margin: 0, fontSize: 13 }} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Name (optional), e.g. Gold hedge" aria-label="Agent name" />
      <textarea
        className="dk-input"
        style={{ margin: 0, fontSize: 13, minHeight: 58, resize: "vertical", paddingTop: 10 }}
        value={purpose}
        maxLength={200}
        onChange={(e) => setPurpose(e.target.value)}
        placeholder="Purpose (optional), e.g. buy BTC up if ETH falls first"
        aria-label="Agent purpose"
      />
      <span className="dk-mono dk-faint" style={{ fontSize: 10.5 }}>Leave both empty and the agent names itself from your first chat, like a chat title.</span>
    </div>
  );

  if (key && !making)
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {made && made.apiKey === key && <KeyReveal {...made} onDone={() => setMade(null)} />}
        <div className="dk-agentcard">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="dk-pill is-good">
              <i aria-hidden />
              agent in use
            </span>
            <span className="dk-agents__name" style={{ fontSize: 15 }}>{data?.name || saved?.name || defaultName(agents.findIndex((a) => a.key === key))}</span>
          </div>
          {editing ? (
            <>
              {form}
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="dk-btn is-sm" disabled={busy || (!name.trim() && !purpose.trim())} onClick={saveProfile}>
                  {busy ? "Saving…" : "Save"}
                </button>
                <button type="button" className="dk-btn is-ghost is-sm" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <p className="dk-agents__purpose" style={{ margin: 0 }}>
              {data?.purpose || saved?.purpose ? (
                <>
                  {data?.purpose || saved?.purpose}
                  {data?.profileBy === "agent" && <span className="dk-faint"> · written by the agent from your chat</span>}
                </>
              ) : (
                "No purpose yet: the agent writes one from your first chat, like a chat title."
              )}
            </p>
          )}
          {data && (
            <span className="dk-mono dk-muted" style={{ fontSize: 11 }}>
              {shortAddr(data.address)} · {Number(data.usdc).toFixed(2)} USDC · limit {data.limits.perTrade}/trade
            </span>
          )}
          <div className="dk-keybox__row">
            <CopyBtn text={key} label="Copy key" />
            <CopyBtn text={claudeCommand(key)} label="Copy Claude command" />
            {!editing && (
              <button
                type="button"
                className="dk-btn is-ghost is-sm"
                onClick={() => {
                  setName(data?.name ?? "");
                  setPurpose(data?.purpose ?? "");
                  setEditing(true);
                }}
              >
                Rename
              </button>
            )}
            <button type="button" className="dk-btn is-ghost is-sm" onClick={() => setMaking(true)}>
              + New agent
            </button>
          </div>
          {err && <p className="dk-note">{err}</p>}
        </div>
        <AgentList active={key} />
        <button type="button" className="dk-mono dk-faint" style={{ fontSize: 11, alignSelf: "flex-start" }} onClick={() => setKey(null)}>
          stop using an agent here
        </button>
      </div>
    );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {!compact && (
        <p className="dk-card__body" style={{ fontSize: 13 }}>
          Reading needs nothing. To trade or launch, the agent acts from <b style={{ color: "var(--ink)", fontWeight: 500 }}>its own agent account</b> on Hedera, inside its limits (10 USDC a trade, 50 a day), and logs every action on Hedera. Make one agent per goal; name it, or let it name itself from your first chat.
        </p>
      )}
      {form}
      <button type="button" className="dk-btn is-block" disabled={busy} onClick={create}>
        {busy ? "Creating on Hedera…" : key ? "Create another agent" : "Create a free test agent"}
      </button>
      {making && (
        <button type="button" className="dk-mono dk-faint" style={{ fontSize: 11, alignSelf: "flex-start" }} onClick={() => setMaking(false)}>
          cancel, keep the current agent
        </button>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <input className="dk-input" style={{ margin: 0, fontSize: 12 }} value={draft} onChange={(e) => setDraft(e.target.value.trim())} placeholder="or paste a dmn_… key you already have" aria-label="Agent key" />
        <button
          type="button"
          className="dk-btn is-ghost is-sm"
          style={{ height: 44 }}
          disabled={!/^dmn_[0-9a-f]{48}$/.test(draft)}
          onClick={() => {
            setKey(draft);
            setDraft("");
            setMaking(false);
          }}
        >
          Connect
        </button>
      </div>
      {err && <p className="dk-note" style={{ wordBreak: "break-word" }}>{err}</p>}
      <AgentList active={key} />
    </div>
  );
}
