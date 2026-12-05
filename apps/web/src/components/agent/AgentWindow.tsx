"use client";

import { MessageSquare, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/cn";
import { apiPost, useAgentKey } from "@/lib/markets";

interface Step {
  tool: string;
  input: unknown;
  ok: boolean;
  output: unknown;
}
interface Msg {
  role: "user" | "assistant";
  content: string;
  steps?: Step[];
  error?: boolean;
}

const WRITE_TOOLS = new Set(["buy", "sell", "redeem", "launch_market", "set_rule", "cancel_rule", "get_test_tokens"]);

/** Minimal rendering for the agent's plain-text replies: "- " bullets and **bold**. */
function Rich({ text }: { text: string }) {
  const bold = (s: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={i} className="text-fg-100">{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>));
  return (
    <div className="flex flex-col gap-1">
      {text.split("\n").map((line, i) =>
        /^\s*[-*•]\s+/.test(line) ? (
          <div key={i} className="flex gap-2 pl-1">
            <span className="text-fg-500">–</span>
            <span>{bold(line.replace(/^\s*[-*•]\s+/, ""))}</span>
          </div>
        ) : line.trim() === "" ? (
          <div key={i} className="h-1" />
        ) : (
          <p key={i}>{bold(line.replace(/^#+\s*/, ""))}</p>
        ),
      )}
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false);
  if (steps.length === 0) return null;
  return (
    <div className="mt-2">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex flex-wrap gap-1.5 text-left">
        {steps.map((s, i) => (
          <span
            key={i}
            className={cn(
              "rounded-[var(--radius-xs)] border px-1.5 py-0.5 font-mono text-[10.5px]",
              !s.ok ? "border-no-400/60 text-no-400" : WRITE_TOOLS.has(s.tool) ? "border-amber-400/60 text-amber-400" : "border-line-600 text-fg-400",
            )}
          >
            {s.tool}
            {!s.ok && " ✗"}
          </span>
        ))}
      </button>
      {open && (
        <pre className="mt-2 max-h-56 overflow-auto rounded-[var(--radius-sm)] border border-line-700 bg-ink-950 p-2 font-mono text-[10.5px] leading-4 text-fg-400">
          {JSON.stringify(steps, null, 1)}
        </pre>
      )}
    </div>
  );
}

function Account() {
  const { key, setKey } = useAgentKey();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await apiPost<{ apiKey: string; address: string; funding: string }>("/api/agent/account", { label: "dashboard" });
      setKey(r.apiKey);
      setNote(`Created ${r.address.slice(0, 10)}… on Hedera testnet (${r.funding}). Your key is saved in this browser only; copy it to use Domino from Claude: ${r.apiKey}`);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (key)
    return (
      <div className="flex items-center justify-between gap-2 border-b border-line-700 px-3 py-2 slug text-fg-400">
        <span>agent account connected · key …{key.slice(-6)}</span>
        <button type="button" className="text-fg-300 hover:text-fg-100" onClick={() => setKey(null)}>
          disconnect
        </button>
        {note && <p className="basis-full break-all normal-case tracking-normal body-sm text-fg-300">{note}</p>}
      </div>
    );
  return (
    <div className="flex flex-col gap-2 border-b border-line-700 px-3 py-3">
      <p className="body-sm text-fg-300">Reading markets needs nothing. To trade, the agent uses your own agent account on Hedera, inside limits (25 tUSDC a trade, 100 a day).</p>
      <div className="flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value.trim())}
          placeholder="dmn_… API key"
          className="h-8 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-line-600 bg-ink-900 px-2 font-mono text-[12px] text-fg-100"
        />
        <button type="button" disabled={!/^dmn_[0-9a-f]{48}$/.test(draft)} onClick={() => setKey(draft)} className="h-8 rounded-[var(--radius-sm)] border border-line-600 px-2 slug text-fg-300 disabled:opacity-40">
          connect
        </button>
      </div>
      <button type="button" disabled={busy} onClick={create} className="h-8 rounded-[var(--radius-sm)] border border-amber-400 bg-amber-400 px-2 slug text-ink-900 disabled:opacity-50">
        {busy ? "creating…" : "create a demo agent account"}
      </button>
      {note && <p className="break-all body-sm text-fg-300">{note}</p>}
    </div>
  );
}

const SUGGESTIONS = ["What markets are open, and what do the agents expect?", "Draft a chain behind ETH falling 1% tomorrow at 15:00 UTC", "How is my account doing?"];

export function AgentWindow() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useAgentKey((s) => s.key);
  const qc = useQueryClient();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Newer browsers return a Promise from scrollIntoView; never hand it to React as a cleanup.
    void end.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    const next: Msg[] = [...messages, { role: "user", content: t }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const r = await apiPost<{ reply: string; steps: Step[] }>("/api/agent/chat", { messages: next.filter((m) => !m.error).map(({ role, content }) => ({ role, content })) }, key);
      setMessages([...next, { role: "assistant", content: r.reply || "(no reply)", steps: r.steps }]);
      if (r.steps.some((s) => s.ok && WRITE_TOOLS.has(s.tool))) void qc.invalidateQueries();
    } catch (e) {
      setMessages([...next, { role: "assistant", content: (e as Error).message, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? "Close the agent" : "Ask the Domino agent"}
        className="fixed bottom-5 right-5 z-[90] inline-flex h-11 items-center gap-2 rounded-full border border-amber-400 bg-amber-400 px-4 slug text-ink-900 shadow-lg hover:bg-amber-300"
      >
        {open ? <X size={16} /> : <MessageSquare size={16} />}
        {open ? "close" : "ask the agent"}
      </button>
      {open && (
        <section
          aria-label="Domino agent"
          className="fixed bottom-20 right-5 z-[90] flex h-[min(640px,calc(100vh-7rem))] w-[min(440px,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-[var(--radius-md)] border border-line-600 bg-ink-850 shadow-2xl"
        >
          <header className="flex items-center justify-between border-b border-line-700 px-3 py-2">
            <h2 className="slug text-fg-300">Domino agent</h2>
            <span className="slug text-fg-500">same tools as MCP · actions logged on Hedera</span>
          </header>
          <Account />
          <div className="flex-1 overflow-y-auto px-3 py-3">
            {messages.length === 0 && (
              <div className="flex flex-col gap-2">
                <p className="body-sm text-fg-400">Ask about markets, have the agent draft a chain behind an event, or trade from your account.</p>
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" onClick={() => void send(s)} className="rounded-[var(--radius-sm)] border border-line-600 px-2.5 py-1.5 text-left body-sm text-fg-300 hover:border-fg-500 hover:text-fg-100">
                    {s}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-col gap-3">
              {messages.map((m, i) => (
                <div key={i} className={cn("max-w-[92%] rounded-[var(--radius-sm)] px-3 py-2 body-sm", m.role === "user" ? "self-end bg-ink-750 text-fg-100" : m.error ? "border border-no-400/50 text-no-400" : "border border-line-700 text-fg-300")}>
                  {m.role === "assistant" && !m.error ? <Rich text={m.content} /> : m.content}
                  {m.steps && <Steps steps={m.steps} />}
                </div>
              ))}
              {busy && <div className="slug text-fg-500">the agent is working…</div>}
              <div ref={end} />
            </div>
          </div>
          <form
            className="flex gap-2 border-t border-line-700 p-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={key ? "Ask or tell the agent what to do…" : "Ask about markets…"}
              className="h-9 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-line-600 bg-ink-900 px-2.5 body-sm text-fg-100"
              aria-label="Message the agent"
            />
            <button type="submit" disabled={busy || !input.trim()} className="h-9 rounded-[var(--radius-sm)] border border-bone-200 bg-bone-200 px-3 slug text-ink-900 disabled:opacity-40">
              send
            </button>
          </form>
        </section>
      )}
    </>
  );
}
