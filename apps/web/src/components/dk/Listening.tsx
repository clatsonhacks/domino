"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiGet } from "@/lib/api";
import { apiPost } from "@/lib/markets";

export interface Insight {
  id: string;
  at: string;
  headline: string;
  source: string;
  url: string;
  take: string;
  market?: string;
  marketTitle?: string;
  event?: string;
  eventLabel?: string;
  side?: boolean;
  action: "buy" | "sell" | "watch" | "draft";
  suggestion: string;
  topic?: string;
}

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/**
 * What the agent heard while you were away: headlines from the news oracle that touch a market
 * (or a price it can open one on), what each means, and a suggestion you can take to the agent.
 * Nothing trades from here; "Ask the agent" opens the conversation, and the agent asks before acting.
 */
export function Listening({ onAsk, limit = 3 }: { onAsk: (text: string) => void; limit?: number }) {
  const qc = useQueryClient();
  const { data } = useQuery<Insight[]>({ queryKey: ["insights"], queryFn: ({ signal }) => apiGet("/api/agent/insights", signal), refetchInterval: 60_000 });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const items = (data ?? []).slice(0, limit);

  const check = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await apiPost<{ read?: number; relevant?: number; added?: number; insights: Insight[]; note?: string }>("/api/agent/listen", {});
      qc.setQueryData(["insights"], r.insights);
      setNote(r.note ?? (r.added ? `${r.added} new from ${r.relevant} relevant headline${r.relevant === 1 ? "" : "s"}` : `read ${r.read ?? 0} headlines: nothing new that moves a market`));
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dk-listen">
      <div className="dk-listen__head">
        <span className="dk-listen__dot" aria-hidden />
        <span className="dk-mono">listening · 14 news sources</span>
        <button type="button" className="dk-mono dk-listen__check" disabled={busy} onClick={check}>
          {busy ? "reading…" : "check now"}
        </button>
      </div>
      {note && <div className="dk-mono dk-faint" style={{ fontSize: 10.5, marginBottom: 8 }}>{note}</div>}
      {items.length === 0 && <p className="dk-faint" style={{ fontSize: 12.5, margin: 0 }}>Nothing yet that moves a market. I read every new headline and tell you when one does.</p>}
      {items.map((x) => (
        <div key={x.id} className="dk-insight">
          <div className="dk-mono dk-faint" style={{ fontSize: 10 }}>
            heard {ago(x.at)} · {x.source}
            {x.marketTitle ? ` · ${x.marketTitle}` : x.topic ? ` · no market on ${x.topic} yet` : ""}
          </div>
          <a className="dk-insight__headline" href={x.url} target="_blank" rel="noreferrer">
            {x.headline}
          </a>
          <div className="dk-insight__take">{x.take}</div>
          <div className="dk-insight__suggest">
            <b>I suggest:</b> {x.suggestion}
          </div>
          <button
            type="button"
            className="dk-chip"
            onClick={() =>
              onAsk(
                `You heard: "${x.headline}" (${x.source}). You suggested: ${x.suggestion} Walk me through it with the current odds${x.marketTitle ? ` in "${x.marketTitle}"` : ""}, and tell me what you would do.`,
              )
            }
          >
            Ask the agent about this →
          </button>
        </div>
      ))}
    </div>
  );
}
