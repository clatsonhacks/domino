"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { readTopic } from "@domino/hedera/browser";
import { cn } from "@/lib/cn";
import { fmtDateTime } from "@/lib/format";
import type { ChainView } from "@/lib/types";
import { parseReveal, verifyCommit, type VerifyResult } from "@/lib/verify";
import { Button } from "../shell/Panel";
import { Check, Cross } from "../primitives/Glyphs";
import { HcsChip } from "./HcsChip";

const MIRROR = process.env.NEXT_PUBLIC_HEDERA_MIRROR ?? "https://testnet.mirrornode.hedera.com";

/**
 * Recomputes sha256(canonicalJson({forecast, salt})) in the browser and lines it up against the
 * commit hash from HCS, character by character. No server round-trip.
 */
export function VerifyDrawer({ view, open, onOpenChange, agentId }: { view: ChainView; open: boolean; onOpenChange(o: boolean): void; agentId?: string }) {
  const agents = view.agents;
  const [sel, setSel] = useState(agentId ?? agents.find((a) => a.revealed)?.agentId ?? agents[0]?.agentId ?? "");
  const agent = agents.find((a) => a.agentId === sel);
  const [expected, setExpected] = useState(agent?.commitHash ?? "");
  const [reveal, setReveal] = useState("");
  const [mirrorState, setMirrorState] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [mirrorMsg, setMirrorMsg] = useState("");
  const [revealSeq, setRevealSeq] = useState<number | undefined>();

  useEffect(() => {
    if (agentId) setSel(agentId);
  }, [agentId]);
  useEffect(() => {
    setExpected(agent?.commitHash ?? "");
    setReveal("");
    setRevealSeq(undefined);
    setMirrorState("idle");
    setMirrorMsg("");
  }, [agent?.agentId, agent?.commitHash]);

  const parsed = useMemo(() => (reveal.trim() ? parseReveal(reveal) : undefined), [reveal]);
  const result: VerifyResult | undefined = useMemo(() => {
    if (!parsed || "error" in parsed || !expected.trim()) return undefined;
    try {
      return verifyCommit(parsed.forecast, parsed.salt, expected);
    } catch {
      return undefined;
    }
  }, [parsed, expected]);

  async function loadFromMirror() {
    if (!agent) return;
    setMirrorState("loading");
    try {
      const recs = await readTopic(view.topicId, { mirrorUrl: MIRROR });
      const r = recs.find((x) => x.message.type === "reveal" && x.message.agentId === agent.agentId);
      if (!r || r.message.type !== "reveal") throw new Error(`no reveal from ${agent.agentId} on topic ${view.topicId} (${recs.length} messages read)`);
      setReveal(JSON.stringify({ forecast: r.message.forecast, salt: r.message.salt }, null, 2));
      setRevealSeq(r.sequenceNumber);
      setMirrorState("ok");
      setMirrorMsg(`Read ${recs.length} messages from ${MIRROR.replace(/^https?:\/\//, "")}; reveal is HCS #${r.sequenceNumber}.`);
    } catch (e) {
      setMirrorState("error");
      setMirrorMsg(`${(e as Error).message}. Simulation topics are not on the public mirror: paste the reveal JSON instead.`);
    }
  }

  const commitTs = view.timeline.find((t) => t.seq === agent?.commitSeq);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink-950/70" />
        <Dialog.Content className="fixed inset-y-0 right-0 z-[81] flex w-full max-w-[520px] flex-col border-l border-line-600 bg-ink-850 focus:outline-none">
          <header className="flex items-start justify-between gap-3 border-b border-line-700 px-5 py-4">
            <div>
              <Dialog.Title className="font-display text-[26px] leading-8 text-fg-100">Verify a reveal</Dialog.Title>
              <Dialog.Description className="mt-1 body-sm text-fg-400">
                sha256(canonicalJson({"{"}forecast, salt{"}"})) must equal the commit hash sealed on HCS before the deadline.
              </Dialog.Description>
            </div>
            <Dialog.Close className="grid size-8 place-items-center rounded-[var(--radius-sm)] text-fg-400 hover:bg-ink-800 hover:text-fg-100" aria-label="Close">
              <X size={16} strokeWidth={1.5} />
            </Dialog.Close>
          </header>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            <label className="flex flex-col gap-1.5">
              <span className="slug text-fg-400">Agent</span>
              <select value={sel} onChange={(e) => setSel(e.target.value)} className="h-9 rounded-[var(--radius-sm)] border border-line-600 bg-ink-750 px-2 data text-fg-100">
                {agents.map((a) => (
                  <option key={a.agentId} value={a.agentId}>
                    {a.name} ({a.agentId}){a.revealed ? "" : " · unrevealed"}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between slug text-fg-400">
                Commit hash
                {agent && <HcsChip topicId={view.topicId} seq={agent.commitSeq} ts={commitTs?.ts} type="commit" />}
              </span>
              <input
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
                spellCheck={false}
                className="h-9 rounded-[var(--radius-sm)] border border-line-600 bg-ink-750 px-2 data-sm text-fg-100"
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="slug text-fg-400">Reveal message (forecast + salt)</span>
                <Button onClick={loadFromMirror} disabled={!agent || mirrorState === "loading"}>
                  {mirrorState === "loading" ? "Reading mirror…" : "Load from Hedera mirror"}
                </Button>
              </div>
              <textarea
                value={reveal}
                onChange={(e) => {
                  setReveal(e.target.value);
                  setRevealSeq(undefined);
                }}
                spellCheck={false}
                rows={10}
                placeholder={'{ "forecast": { … }, "salt": "64 hex chars" }'}
                className="rounded-[var(--radius-sm)] border border-line-600 bg-ink-750 p-2 data-sm text-fg-100 placeholder:text-fg-500"
              />
              {mirrorMsg && <p className={cn("micro", mirrorState === "error" ? "text-no-400" : "text-fg-400")}>{mirrorMsg}</p>}
              {parsed && "error" in parsed && <p className="micro text-no-400">{parsed.error}</p>}
            </div>

            {result && (
              <div className="flex flex-col gap-3 rounded-[var(--radius-sm)] border border-line-700 bg-ink-900/50 p-3">
                <HashCompare label="computed" value={result.computed} other={result.expected} mismatchAt={result.firstMismatch} />
                <HashCompare label="on HCS" value={result.expected} other={result.computed} mismatchAt={result.firstMismatch} />
                {result.match ? (
                  <p className="flex items-start gap-2 body-sm text-yes-400">
                    <Check size={14} className="mt-1" />
                    <span>
                      MATCH · this forecast was sealed at HCS #{agent?.commitSeq}
                      {commitTs ? `, ${fmtDateTime(commitTs.tsMs)}` : ""}, before the deadline {fmtDateTime(view.commitDeadline)}.
                      {revealSeq ? ` Revealed at HCS #${revealSeq}.` : ""}
                    </span>
                  </p>
                ) : (
                  <p className="flex items-start gap-2 body-sm text-no-400">
                    <Cross size={14} className="mt-1" />
                    MISMATCH from character {result.firstMismatch + 1}. The reveal does not open this commit.
                  </p>
                )}
              </div>
            )}
          </div>
          <footer className="border-t border-line-700 px-5 py-3 micro text-fg-400">Computed in this browser with @domino/core canonicalJson + sha256. No server round-trip.</footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function HashCompare({ label, value, other, mismatchAt }: { label: string; value: string; other: string; mismatchAt: number }) {
  return (
    <div>
      <div className="slug text-fg-400">{label}</div>
      <div className="break-all data-sm" aria-label={`${label} ${value}`}>
        {value.split("").map((ch, i) => (
          <span key={i} className={mismatchAt === -1 || i < mismatchAt ? "text-yes-400" : ch === other[i] ? "text-no-400/70" : "text-no-400"}>
            {ch}
          </span>
        ))}
      </div>
    </div>
  );
}
