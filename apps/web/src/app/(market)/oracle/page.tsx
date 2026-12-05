"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Facts, PageHead, Pill } from "@/components/dk/Page";
import { apiGet } from "@/lib/api";

/* Shapes served by /api/oracle/* (see packages/services/src/newsoracle.ts). */
type Source = { sourceId: string; name: string; tier: number; ownerGroup: string; lastPollAt: string | null; lastOk: boolean | null; captures: number; pollsToday: number };
type Result =
  | { kind: "ANSWER"; value: "YES" | "NO"; via: "PRIMARY" | "INDEPENDENT" | "ABSENCE"; independentGroups: number; oneSourceOnly: boolean; basis: { sourceId: string; captureId: string; group: number }[]; notes: string[] }
  | { kind: "NOT_YET" | "CONFLICT" | "CANNOT_BE_KNOWN"; reason: string; detail: string };
type Summary = { chainId: string; nodeId: string; recordHash: string; at: string; question: string; result: Result; captures: number; readers: number };
type Claim = { captureId: string; answer: string; quote: string; sourceId: string };
type Rec = Summary & {
  question: { question: string; yesIf: string; primary: string[]; minIndependent: number; window: { start: string; end: string } };
  captures: { id: string; sourceId: string; tier: number; url: string; title: string; publishedAt: string }[];
  readings: { readerId: string; model: string; validation: { accepted: Claim[]; leads: (Claim & { why: string })[]; rejected: { reason: string }[] }; error: string | null }[];
  replay: { ok: boolean; hashOk: boolean };
};

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
const fmt = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function Verdict({ r }: { r: Result }) {
  if (r.kind === "ANSWER") return <Pill tone={r.value === "YES" ? "good" : "bad"}>{r.value} · {r.via === "PRIMARY" ? "primary source" : r.via === "ABSENCE" ? "nobody reported it" : `${r.independentGroups} independent`}</Pill>;
  return <Pill tone={r.kind === "NOT_YET" ? "quiet" : "bad"}>{r.kind.replace(/_/g, " ").toLowerCase()}</Pill>;
}

function RecordView({ hash }: { hash: string }) {
  const q = useQuery<Rec>({ queryKey: ["oracle-record", hash], queryFn: ({ signal }) => apiGet(`/api/oracle/records/${hash}`, signal) });
  if (q.isLoading) return <div className="dk-muted">Reading the record…</div>;
  if (!q.data) return <div className="dk-muted">Record not found.</div>;
  const r = q.data;
  const cap = new Map(r.captures.map((c) => [c.id, c]));
  return (
    <div className="dk-stack">
      <div>
        <div style={{ fontSize: 17, fontWeight: 600 }}>{r.question.question}</div>
        <div className="dk-muted" style={{ marginTop: 6, fontSize: 13.5 }}>
          YES if: {r.question.yesIf} · window {fmt(r.question.window.start)} → {fmt(r.question.window.end)} · primary {r.question.primary.join(", ") || "none"} · needs {r.question.minIndependent} independent publishers
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
          <Verdict r={r.result} />
          <Pill tone={r.replay.ok ? "good" : "bad"}>{r.replay.ok ? "replayed without a model: same result" : "replay differs"}</Pill>
          <Pill tone={r.replay.hashOk ? "good" : "bad"}>{r.replay.hashOk ? "hash intact" : "hash broken"}</Pill>
        </div>
        {r.result.kind === "ANSWER" ? (
          <div className="dk-muted" style={{ marginTop: 8, fontSize: 13 }}>{r.result.notes.join(" · ")}</div>
        ) : (
          <div className="dk-muted" style={{ marginTop: 8, fontSize: 13 }}>{r.result.detail}</div>
        )}
        <div className="dk-muted" style={{ marginTop: 6, fontSize: 12, fontFamily: "var(--dk-mono, monospace)", wordBreak: "break-all" }}>sha256 {r.recordHash}</div>
      </div>
      {r.readings.map((rd) => (
        <div key={rd.readerId} className="dk-card" style={{ padding: 16 }}>
          <div className="dk-card__head">
            <span className="dk-card__label">{rd.readerId}</span>
            <span className="dk-card__meta">{rd.model}</span>
          </div>
          {rd.error && <div className="dk-muted">reader failed: {rd.error}</div>}
          {rd.validation.accepted.length === 0 && !rd.error && <div className="dk-muted">No quote passed the checks.</div>}
          {rd.validation.accepted.map((c, i) => {
            const k = cap.get(c.captureId);
            return (
              <blockquote key={i} style={{ margin: "10px 0", paddingLeft: 12, borderLeft: "2px solid var(--dk-line, #ccc)" }}>
                <div>“{c.quote}”</div>
                <div className="dk-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                  {c.answer} · {k ? <a className="dk-link" href={k.url} target="_blank" rel="noreferrer">{c.sourceId}: {k.title} ↗</a> : c.sourceId}
                  {k && ` · published ${fmt(k.publishedAt)}`}
                </div>
              </blockquote>
            );
          })}
          {(rd.validation.leads.length > 0 || rd.validation.rejected.length > 0) && (
            <div className="dk-muted" style={{ fontSize: 12.5 }}>
              {rd.validation.leads.length} hedged statement(s) kept as leads, not counted · {rd.validation.rejected.length} claim(s) refused by the checks
              {rd.validation.rejected.length > 0 && ` (${[...new Set(rd.validation.rejected.map((x) => x.reason))].join(", ").toLowerCase()})`}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default function OraclePage() {
  const sources = useQuery<Source[]>({ queryKey: ["oracle-sources"], queryFn: ({ signal }) => apiGet("/api/oracle/sources", signal), refetchInterval: 60_000 });
  const records = useQuery<Summary[]>({ queryKey: ["oracle-records"], queryFn: ({ signal }) => apiGet("/api/oracle/records", signal), refetchInterval: 60_000 });
  const [open, setOpen] = useState<string | null>(null);
  const shown = open ?? records.data?.find((r) => r.result.kind === "ANSWER")?.recordHash ?? null;
  const up = sources.data?.filter((s) => s.lastOk).length ?? 0;

  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="news oracle"
          title="Events settle from the news,"
          accent="never from one voice."
          lede="Price events settle from Pyth. Events like “Trump signs a tariff order” settle from the news oracle: it reads twelve registered public feeds, two models from different families pull exact quotes, and code checks every quote. The official source decides alone once its page has stood for an hour; otherwise it takes independent publishers (two outlets of one owner, or one wire story run twice, count once). Every settlement is a hashed record anyone can replay without a model."
          authority="whitehouse · ustr · fed · bbc · npr · guardian · cnbc · nbc · al jazeera · politico · fox · cbs"
        />
        <Facts
          items={[
            ["Sources polling", sources.data ? `${up} / ${sources.data.length}` : "—"],
            ["Captured articles", sources.data ? String(sources.data.reduce((a, s) => a + s.captures, 0)) : "—"],
            ["Settlements", records.data ? String(records.data.length) : "—"],
            ["Readers", "gpt-oss · qwen"],
          ]}
        />

        <div className="dk-grid2">
          <div className="dk-stack">
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">settlements</span>
                <span className="dk-card__meta">{records.isLoading ? "reading…" : "newest first"}</span>
              </div>
              <table className="dk-table">
                <tbody>
                  {(records.data ?? []).map((r) => (
                    <tr key={r.recordHash} onClick={() => setOpen(r.recordHash)} style={{ cursor: "pointer", background: shown === r.recordHash ? "var(--dk-tint, rgba(0,0,0,.04))" : undefined }}>
                      <td>
                        {r.question}
                        <div className="dk-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                          {r.chainId} / {r.nodeId} · {fmt(r.at)} · {r.captures} articles · {r.readers} readers
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <Verdict r={r.result} />
                      </td>
                    </tr>
                  ))}
                  {records.data?.length === 0 && (
                    <tr>
                      <td className="dk-muted">No settlement yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">registered sources</span>
                <span className="dk-card__meta">polled every 10 min</span>
              </div>
              <table className="dk-table">
                <tbody>
                  {(sources.data ?? []).map((s) => (
                    <tr key={s.sourceId}>
                      <td>
                        {s.name}
                        <div className="dk-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                          {s.tier === 1 ? "primary (official)" : "news"} · owner {s.ownerGroup} · {s.captures} articles · {s.pollsToday} polls today
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <Pill tone={s.lastOk ? "live" : s.lastOk === false ? "bad" : "quiet"}>{ago(s.lastPollAt)}</Pill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="dk-card" style={{ alignSelf: "start" }}>
            <div className="dk-card__head">
              <span className="dk-card__label">the record</span>
              <span className="dk-card__meta">quotes, sources, replay</span>
            </div>
            {shown ? <RecordView hash={shown} /> : <div className="dk-muted">Pick a settlement.</div>}
          </div>
        </div>
      </div>
    </section>
  );
}
