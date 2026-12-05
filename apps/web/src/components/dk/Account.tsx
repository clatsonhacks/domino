"use client";

import { useState } from "react";
import { apiPost, useAccount, useAgentKey } from "@/lib/markets";

/** Connect an existing agent key, or create a funded test account. */
export function Account({ compact }: { compact?: boolean }) {
  const { key, setKey } = useAgentKey();
  const { data } = useAccount();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await apiPost<{ apiKey: string; address: string; funding: string }>("/api/agent/account", { label: "dashboard" });
      setKey(r.apiKey);
      setNote(`Created ${r.address.slice(0, 10)}… on Hedera testnet (${r.funding}). Your key is kept in this browser only; copy it to use Domino from Claude or ChatGPT: ${r.apiKey}`);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (key)
    return (
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <span className="dk-pill is-good">
          <i aria-hidden />
          agent connected
        </span>
        {data && <span className="dk-mono dk-muted" style={{ fontSize: 11 }}>{data.address.slice(0, 8)}… · {Number(data.tUSDC).toFixed(2)} tUSDC · limit {data.limits.perTrade}/trade</span>}
        <button className="dk-mono dk-faint" style={{ fontSize: 11, marginLeft: "auto" }} onClick={() => setKey(null)}>
          disconnect
        </button>
        {note && <p className="dk-note" style={{ flexBasis: "100%", wordBreak: "break-all" }}>{note}</p>}
      </div>
    );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {!compact && (
        <p className="dk-card__body" style={{ fontSize: 13 }}>
          Reading needs nothing. To trade or launch, the agent acts from <b style={{ color: "var(--ink)", fontWeight: 500 }}>your own agent account</b> on Hedera, inside its limits (25 tUSDC a trade, 100 a day), and logs every action on Hedera.
        </p>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <input className="dk-input" style={{ margin: 0, fontSize: 12 }} value={draft} onChange={(e) => setDraft(e.target.value.trim())} placeholder="dmn_… your agent key" aria-label="Agent key" />
        <button className="dk-btn is-ghost is-sm" style={{ height: 44 }} disabled={!/^dmn_[0-9a-f]{48}$/.test(draft)} onClick={() => setKey(draft)}>
          Connect
        </button>
      </div>
      <button className="dk-btn is-block" disabled={busy} onClick={create}>
        {busy ? "Creating on Hedera…" : "Create a free test account"}
      </button>
      {note && <p className="dk-note" style={{ wordBreak: "break-all" }}>{note}</p>}
    </div>
  );
}
