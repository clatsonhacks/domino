"use client";

import { useState } from "react";
import { useAgentKey } from "@/lib/markets";
import { CopyBtn } from "./Account";
import { useAgentUI } from "./agentStore";

const MCP_URL = (process.env.NEXT_PUBLIC_DOMINO_MCP ?? "http://127.0.0.1:8790/mcp").replace(/\/$/, "");

function Snippet({ title, text, note, secret }: { title: string; text: string; note?: React.ReactNode; secret?: string | null }) {
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span className="dk-card__label">{title}</span>
        <CopyBtn text={text} />
      </div>
      <pre className="dk-mono" style={{ fontSize: 11.5, whiteSpace: "pre-wrap", wordBreak: "break-all", background: "rgba(255,255,255,0.03)", boxShadow: "inset 0 0 0 1px var(--hair)", borderRadius: 10, padding: 12, margin: "8px 0 0" }}>
        {secret ? text.split(secret).join(`${secret.slice(0, 8)}…${secret.slice(-4)}`) : text}
      </pre>
      {note && <p className="dk-card__foot" style={{ marginTop: 6 }}>{note}</p>}
    </div>
  );
}

/**
 * The MCP connector: the same agent, its tools and limits, inside Claude or ChatGPT.
 * Read tools (markets, quotes, prepared wallet transactions) need nothing; trading for you needs
 * an agent key, which is what the agent account is for.
 */
export function ConnectAI() {
  const key = useAgentKey((s) => s.key);
  const setOpen = useAgentUI((s) => s.setOpen);
  const [shown, setShown] = useState(false);
  const k = key ?? "<your agent key>";
  const secret = shown ? null : key;
  return (
    <div className="dk-card">
      <div className="dk-card__head">
        <span className="dk-card__label">use domino in claude or chatgpt</span>
        <span className="dk-card__meta">mcp · 20 tools</span>
      </div>
      <p className="dk-card__body">
        The Domino agent is also an MCP server. Without a key, Claude or ChatGPT can read every market, quote trades and prepare transactions for your own wallet. With an agent key it can trade for you, inside the limits you set.
        {!key && (
          <>
            {" "}
            <button className="dk-link" onClick={() => setOpen(true)}>
              Create an agent key
            </button>{" "}
            only if you want that.
          </>
        )}
      </p>
      {key && (
        <div className="dk-keybox" style={{ marginTop: 16 }}>
          <div className="dk-keybox__head">
            <span className="dk-card__label">your agent key</span>
            <button type="button" className="dk-mono dk-faint" style={{ fontSize: 11 }} onClick={() => setShown(!shown)}>
              {shown ? "hide" : "show"}
            </button>
          </div>
          <code className="dk-keybox__key">{shown ? key : `${key.slice(0, 8)}${"•".repeat(16)}${key.slice(-4)}`}</code>
          <div className="dk-keybox__row">
            <CopyBtn text={key} label="Copy key" strong />
          </div>
        </div>
      )}
      <Snippet title="claude code" secret={secret} text={`claude mcp add --transport http domino ${MCP_URL} --header "Authorization: Bearer ${k}"`} />
      <Snippet
        title="claude desktop · claude_desktop_config.json" secret={secret}
        text={JSON.stringify({ mcpServers: { domino: { command: "npx", args: ["-y", "mcp-remote", MCP_URL, "--header", `Authorization: Bearer ${k}`] } } }, null, 2)}
        note="Settings → Developer → Edit config, paste under mcpServers, restart Claude."
      />
      <Snippet
        title="chatgpt · developer mode connector" secret={secret}
        text={`${MCP_URL.replace("http://127.0.0.1:8790", "https://<your-tunnel>")}/${k}`}
        note={
          MCP_URL.startsWith("https://") ? (
            <>ChatGPT: Settings → Apps &amp; Connectors → Advanced → Developer mode → Create, with this URL and no authentication. The key in the path stands in for the header.</>
          ) : (
            <>
              ChatGPT needs a public HTTPS address: run <span className="dk-mono">cloudflared tunnel --url http://127.0.0.1:8790</span>, then Settings → Apps &amp; Connectors → Advanced → Developer mode → Create, with this URL and no authentication. The key in the path stands in for the header.
            </>
          )
        }
      />
    </div>
  );
}
