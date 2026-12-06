"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ISend } from "./Icons";
import { WRITE_TOOLS, type Msg, type Step } from "./useAgentChat";

function Rich({ text }: { text: string }) {
  const bold = (s: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>));
  return (
    <>
      {text.split("\n").map((line, i) =>
        /^\s*[-*•]\s+/.test(line) ? (
          <div key={i} className="dk-msg__line">
            <span>{bold(line.replace(/^\s*[-*•]\s+/, ""))}</span>
          </div>
        ) : line.trim() === "" ? (
          <div key={i} style={{ height: 8 }} />
        ) : (
          <div key={i}>{bold(line.replace(/^#+\s*/, ""))}</div>
        ),
      )}
    </>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false);
  if (steps.length === 0) return null;
  return (
    <>
      <div className="dk-steps">
        {steps.map((s, i) => (
          <button key={i} className={`dk-pill${!s.ok ? " is-bad" : WRITE_TOOLS.has(s.tool) ? " is-live" : ""}`} onClick={() => setOpen((o) => !o)} title="Show what the agent did">
            <i aria-hidden />
            {s.tool}
          </button>
        ))}
      </div>
      {open && (
        <pre className="dk-mono" style={{ marginTop: 10, maxHeight: 240, overflow: "auto", fontSize: 10.5, lineHeight: 1.5, background: "#111", borderRadius: 12, padding: 12, color: "var(--ink-2nd)", whiteSpace: "pre-wrap" }}>
          {JSON.stringify(steps, null, 1)}
        </pre>
      )}
    </>
  );
}

/** The agent's last line asks for a decision ("Shall I?"): offer one-click answers. */
const ASKS = /(shall i|should i|want me to|would you like|do you want|go ahead|confirm|set (it|that) up)[^?]*\?\s*$/i;

export function Thread({ messages, busy, intro, onReply }: { messages: Msg[]; busy: boolean; intro?: ReactNode; onReply?: (text: string) => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy]);
  return (
    <div className="dk-chat">
      {messages.length === 0 && intro}
      {messages.map((m, i) =>
        m.role === "user" ? (
          <div key={i} className="dk-msg is-me">
            {m.content}
          </div>
        ) : (
          <div key={i} className="dk-msg is-bot" style={m.error ? { color: "var(--loss)" } : undefined}>
            <div className="dk-msg__who">domino agent</div>
            {m.error ? m.content : <Rich text={m.content} />}
            {m.steps && <Steps steps={m.steps} />}
            {onReply && !busy && !m.error && i === messages.length - 1 && ASKS.test(m.content.replace(/[*_`]/g, "").trim()) && (
              <div className="dk-confirm">
                <button type="button" className="dk-btn is-sm" onClick={() => onReply("Yes, do it.")}>
                  Yes, do it
                </button>
                <button type="button" className="dk-btn is-ghost is-sm" onClick={() => onReply("No, not now.")}>
                  No
                </button>
              </div>
            )}
          </div>
        ),
      )}
      {busy && <div className="dk-thinking">working on hedera</div>}
      <div ref={end} />
    </div>
  );
}

export function Composer({ onSend, busy, placeholder }: { onSend(text: string): void; busy: boolean; placeholder: string }) {
  const [v, setV] = useState("");
  const go = () => {
    if (!v.trim() || busy) return;
    onSend(v);
    setV("");
  };
  return (
    <form
      className="dk-composer"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <textarea
        value={v}
        rows={1}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            go();
          }
        }}
        placeholder={placeholder}
        aria-label="Message the agent"
      />
      <button className="dk-btn is-sm" type="submit" disabled={busy || !v.trim()} aria-label="Send" style={{ height: 40, width: 40, padding: 0 }}>
        <ISend style={{ width: 16, height: 16 }} />
      </button>
    </form>
  );
}
