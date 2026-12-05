"use client";

import { useEffect, useRef, useState } from "react";
import { agentHue } from "@/lib/avatar";
import { cn } from "@/lib/cn";
import { sourceDirection, sourceSymbol, type ReplayState } from "@/lib/derive";
import { fmtLog, fmtProb } from "@/lib/format";
import type { AgentChainView, ChainView, NodeView } from "@/lib/types";
import { AgentAvatar } from "../agent/AgentAvatar";
import { Check, Lock } from "../primitives/Glyphs";
import { ProbabilityBar } from "../primitives/ProbabilityBar";
import { SkillValue } from "../primitives/SkillValue";
import { StatusTag } from "../primitives/StatusTag";
import { HashChip } from "../proof/HashChip";
import { HcsChip } from "../proof/HcsChip";

/** Hex scramble that settles left to right into the real value (the unseal moment, §6.5). */
function Decode({ text, play }: { text: string; play: boolean }) {
  const [shown, setShown] = useState(text);
  const raf = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!play) {
      setShown(text);
      return;
    }
    const start = performance.now();
    const hex = "0123456789abcdef";
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 500);
      const fixed = Math.floor(k * text.length);
      setShown(text.slice(0, fixed) + Array.from(text.slice(fixed), () => hex[Math.floor(Math.random() * 16)]).join(""));
      if (k < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current!);
  }, [text, play]);
  return <span className="tnum">{shown}</span>;
}

function Sealed() {
  return (
    <span aria-label="sealed" className="inline-block h-3 w-9 rounded-[1px] bg-ink-750 align-middle [background-image:repeating-linear-gradient(90deg,#2e333b_0_3px,transparent_3px_5px)]" />
  );
}

export function LinkInspector({
  view,
  node,
  replay,
  animate,
  highlightAgent,
  onHighlightAgent,
  onVerify,
}: {
  view: ChainView;
  node: NodeView;
  replay: ReplayState;
  animate: boolean;
  highlightAgent?: string;
  onHighlightAgent?(id: string | undefined): void;
  onVerify?(agentId: string): void;
}) {
  const parent = view.nodes.find((n) => n.id === node.parent);
  const csym = sourceSymbol(node.source);
  const cdir = sourceDirection(node.source);
  const psym = parent ? sourceSymbol(parent.source) : undefined;
  const pdir = parent ? sourceDirection(parent.source) : undefined;
  const isRoot = node.parent === null;
  const c = view.consensus?.forecast;
  const cl = c?.links[node.id];
  const parentOutcome = parent ? replay.nodes.find((n) => n.id === parent.id) : undefined;
  const parentYes = parentOutcome?.state === "resolved_yes";
  const parentNo = parentOutcome?.state === "resolved_no";
  const showValues = !!replay.probabilities;

  const rAgents = new Map(replay.agents.map((a) => [a.agentId, a]));
  const agents = view.agents.filter((a) => a.agentId !== "baseline" && rAgents.get(a.agentId)?.committed);
  const baseline = view.agents.find((a) => a.agentId === "baseline");
  const baselineRevealed = baseline && rAgents.get("baseline")?.revealed;
  const deadlinePassed = replay.atMs >= Date.parse(view.commitDeadline);

  // Track which agents just unsealed (for the decode scramble).
  const prevRevealed = useRef<Set<string>>(new Set());
  const justRevealed = new Set<string>();
  for (const a of agents) if (rAgents.get(a.agentId)?.revealed && !prevRevealed.current.has(a.agentId)) justRevealed.add(a.agentId);
  useEffect(() => {
    prevRevealed.current = new Set(agents.filter((a) => rAgents.get(a.agentId)?.revealed).map((a) => a.agentId));
  });

  const label = (k: "p" | "par" | "notpar") =>
    k === "p" ? `P(${csym} ${cdir ?? ""})` : `P(${csym} ${cdir ?? ""} | ${k === "notpar" ? "¬" : ""}${psym} ${pdir ?? ""})`;

  const scoreFor = (a: AgentChainView) => (rAgents.get(a.agentId)?.graded || replay.isHead ? a.links.find((l) => l.nodeId === node.id) : undefined);
  const showScore = agents.some((a) => scoreFor(a));

  const critique = view.round?.critique?.reviews.flatMap((r) => r.issues.filter((i) => i.nodeId === node.id).map((i) => ({ ...i, agentId: r.agentId, verdict: r.verdict }))) ?? [];
  const revisions = view.round?.agents.flatMap((a) => a.revisions.filter((r) => r.nodeId === node.id).map((r) => ({ ...r, agentId: a.agentId }))) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="slug text-fg-400">
          {isRoot ? "ROOT NODE" : "LINK"} · {node.linkType}
        </div>
        <h3 className="mt-1 font-display text-[22px] leading-7 text-fg-100">{node.label}</h3>
      </div>

      {/* Consensus lanes */}
      <div className="flex flex-col gap-3 rounded-[var(--radius-sm)] border border-line-700 bg-ink-900/40 p-3">
        <div className="flex items-center justify-between slug text-fg-400">
          <span>
            CONSENSUS · {view.consensus ? (view.consensus.source === "revealed" ? "REVEALED MEAN (LOG-ODDS)" : "DESK WORKING FORECAST") : "NOT PUBLISHED"}
          </span>
          {replay.hindsight && <StatusTag tone="amber">IN HINDSIGHT</StatusTag>}
        </div>
        {isRoot ? (
          <Lane label={label("p")} value={showValues ? c?.root.p : undefined} baseline={baselineRevealed ? baseline?.forecast?.root.p : undefined} agents={agents} pick={(a) => (rAgents.get(a.agentId)?.revealed ? a.forecast?.root.p : undefined)} highlight={highlightAgent} onTick={onHighlightAgent} />
        ) : (
          <>
            <Lane
              label={label("par")}
              value={showValues ? cl?.pGivenParent : undefined}
              tone={parentYes ? "taken" : parentNo ? "dimmed" : "neutral"}
              baseline={baselineRevealed ? baseline?.forecast?.links[node.id]?.pGivenParent : undefined}
              agents={agents}
              pick={(a) => (rAgents.get(a.agentId)?.revealed ? a.forecast?.links[node.id]?.pGivenParent : undefined)}
              highlight={highlightAgent}
              onTick={onHighlightAgent}
            />
            <Lane
              label={label("notpar")}
              value={showValues ? cl?.pGivenNotParent : undefined}
              tone={parentNo ? "taken" : parentYes ? "dimmed" : "neutral"}
              baseline={baselineRevealed ? baseline?.forecast?.links[node.id]?.pGivenNotParent : undefined}
              agents={agents}
              pick={(a) => (rAgents.get(a.agentId)?.revealed ? a.forecast?.links[node.id]?.pGivenNotParent : undefined)}
              highlight={highlightAgent}
              onTick={onHighlightAgent}
            />
          </>
        )}
        {!deadlinePassed && (
          <p className="body-sm text-fg-300">
            Agents are sealing forecasts. {replay.committed}/{agents.length || replay.committed} committed. Values stay sealed until each agent reveals.
          </p>
        )}
      </div>

      {/* Agent forecast table */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px]">
          <caption className="sr-only">Agent forecasts for {node.id}</caption>
          <thead>
            <tr className="border-b border-line-700 text-left slug text-fg-400">
              <th scope="col" className="py-2 pr-2 font-medium">Agent</th>
              {isRoot ? (
                <th scope="col" className="px-2 text-right font-medium">P</th>
              ) : (
                <>
                  <th scope="col" className="px-2 text-right font-medium">P|PAR</th>
                  <th scope="col" className="px-2 text-right font-medium">P|¬PAR</th>
                  <th scope="col" className="px-2 text-right font-medium">Δ</th>
                </>
              )}
              {showScore && (
                <>
                  <th scope="col" className="px-2 text-right font-medium">LOG</th>
                  <th scope="col" className="pl-2 text-right font-medium">SKILL</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {agents.map((a) => {
              const ra = rAgents.get(a.agentId)!;
              const f = a.forecast;
              const l = f?.links[node.id];
              const sc = scoreFor(a);
              const dim = highlightAgent && highlightAgent !== a.agentId;
              const play = animate && justRevealed.has(a.agentId);
              const cells = isRoot ? [f?.root.p] : [l?.pGivenParent, l?.pGivenNotParent, l ? Math.abs(l.pGivenParent - l.pGivenNotParent) : undefined];
              return (
                <tr
                  key={a.agentId}
                  className={cn("h-9 border-b border-line-700 transition-opacity", dim && "opacity-30", highlightAgent === a.agentId && "bg-ink-800")}
                  style={{ boxShadow: highlightAgent === a.agentId ? `inset 2px 0 0 ${agentHue(a.agentId)}` : undefined }}
                >
                  <th scope="row" className="py-1 pr-2 text-left font-normal">
                    <span className="flex items-center gap-2">
                      <button type="button" aria-pressed={highlightAgent === a.agentId} onClick={() => onHighlightAgent?.(highlightAgent === a.agentId ? undefined : a.agentId)} className="flex items-center gap-2 text-left">
                        <AgentAvatar agentId={a.agentId} size={20} />
                        <span className="data-sm text-fg-100">{a.name}</span>
                      </button>
                      {ra.revealed ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onVerify?.(a.agentId);
                          }}
                          className="inline-flex items-center gap-1 rounded-[2px] bg-yes-900 px-1 slug text-yes-400 hover:outline hover:outline-1 hover:outline-yes-400"
                          title="Commit verified by the ledger (sha256 match). Click to recompute in your browser."
                        >
                          <Check size={10} /> VERIFIED
                        </button>
                      ) : null}
                    </span>
                  </th>
                  {ra.revealed && f
                    ? cells.map((v, i) => (
                        <td key={i} className="px-2 text-right data-sm text-fg-100">
                          <Decode text={fmtProb(v)} play={play} />
                        </td>
                      ))
                    : (
                        <td colSpan={cells.length} className="px-2 text-right">
                          <span className="inline-flex items-center gap-1.5">
                            <Lock size={11} className="text-fg-400" />
                            <HashChip hash={a.commitHash} />
                            <HcsChip topicId={view.topicId} seq={a.commitSeq} type="commit" />
                            <Sealed />
                          </span>
                        </td>
                      )}
                  {showScore && (
                    <>
                      <td className="px-2 text-right data-sm text-fg-300">{sc ? fmtLog(sc.logScore) : "—"}</td>
                      <td className="pl-2 text-right">{sc ? <SkillValue skill={sc.skill} className="data-sm" /> : <span className="data-sm text-fg-500">—</span>}</td>
                    </>
                  )}
                </tr>
              );
            })}
            {baseline && (
              <tr className="h-9 border-b border-line-700 bg-ink-900/40">
                <th scope="row" className="py-1 pr-2 text-left font-normal">
                  <span className="flex items-center gap-2">
                    <span className="slug text-fg-300">BASELINE</span>
                    <span className="micro text-fg-400">historical rate</span>
                  </span>
                </th>
                {baselineRevealed && baseline.forecast ? (
                  (isRoot
                    ? [baseline.forecast.root.p]
                    : [baseline.forecast.links[node.id]?.pGivenParent, baseline.forecast.links[node.id]?.pGivenNotParent, baseline.forecast.links[node.id] ? Math.abs(baseline.forecast.links[node.id]!.pGivenParent - baseline.forecast.links[node.id]!.pGivenNotParent) : undefined]
                  ).map((v, i) => (
                    <td key={i} className="px-2 text-right data-sm text-fg-300">
                      {fmtProb(v)}
                    </td>
                  ))
                ) : (
                  <td colSpan={isRoot ? 1 : 3} className="px-2 text-right">
                    <Sealed />
                  </td>
                )}
                {showScore && (
                  <>
                    <td className="px-2 text-right data-sm text-fg-400">—</td>
                    <td className="pl-2 text-right data-sm text-fg-400">0.000</td>
                  </>
                )}
              </tr>
            )}
          </tbody>
        </table>
        {agents.length === 0 && <p className="py-4 body-sm text-fg-400">No commits on the topic yet.</p>}
      </div>

      {/* Rationale */}
      {agents.some((a) => rAgents.get(a.agentId)?.revealed && a.forecast?.rationale?.[node.id]) && (
        <div className="flex flex-col gap-3">
          <div className="slug text-fg-400">RATIONALE · REVEALED ON HCS</div>
          {agents
            .filter((a) => rAgents.get(a.agentId)?.revealed && a.forecast?.rationale?.[node.id])
            .map((a) => (
              <blockquote key={a.agentId} className={cn("border-l-2 pl-3 transition-opacity", highlightAgent && highlightAgent !== a.agentId && "opacity-30")} style={{ borderColor: agentHue(a.agentId) }}>
                <p className="body-sm text-fg-100">{a.forecast!.rationale![node.id]}</p>
                <footer className="mt-1 micro text-fg-400">{a.name}</footer>
              </blockquote>
            ))}
        </div>
      )}

      {/* Critic exchange (operator transcript) */}
      {(critique.length > 0 || revisions.length > 0) && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2 slug text-fg-400">
            CRITIC REVIEW <StatusTag tone="neutral">OFF-CHAIN NOTE</StatusTag>
          </div>
          {critique.map((c, i) => (
            <div key={i} className="ml-1 border-l border-line-600 pl-3">
              <p className="body-sm text-fg-300">
                <span className="data-sm text-fg-400">critic → {c.agentId}</span>{" "}
                <span className={cn("slug", c.severity === "major" ? "text-no-400" : "text-amber-400")}>{c.severity}</span>
              </p>
              <p className="body-sm text-fg-100">{c.comment}</p>
            </div>
          ))}
          {revisions.length > 0 && (
            <ul className="ml-1 flex flex-col gap-1 border-l border-line-600 pl-3">
              {revisions.map((r, i) => (
                <li key={i} className="data-sm text-fg-300">
                  <span className="text-fg-400">{r.agentId}</span> revised {r.field === "p" ? "P" : r.field === "pGivenParent" ? "P|par" : "P|¬par"} {fmtProb(r.before)} → <span className="text-fg-100">{fmtProb(r.after)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="micro text-fg-400">From the operator&apos;s round transcript, published after the commit deadline. Not on HCS.</p>
        </div>
      )}
    </div>
  );
}

function Lane({
  label,
  value,
  tone = "neutral",
  baseline,
  agents,
  pick,
  highlight,
  onTick,
}: {
  label: string;
  value?: number;
  tone?: "neutral" | "taken" | "dimmed";
  baseline?: number;
  agents: AgentChainView[];
  pick(a: AgentChainView): number | undefined;
  highlight?: string;
  onTick?(id: string | undefined): void;
}) {
  const ticks = agents
    .map((a) => ({ a, v: pick(a) }))
    .filter((x): x is { a: AgentChainView; v: number } => x.v !== undefined)
    .map(({ a, v }) => ({ id: a.agentId, hue: agentHue(a.agentId), value: v, label: `${a.name}: ${fmtProb(v)}`, dim: !!highlight && highlight !== a.agentId }));
  return (
    <div>
      <div className="mb-0.5 flex items-baseline justify-between">
        <span className={cn("data-sm", tone === "taken" ? "text-amber-400" : "text-fg-300")}>{label}</span>
        <span className="font-display text-[22px] leading-none text-fg-100 tnum">{value !== undefined ? fmtProb(value) : <span className="slug text-fg-400">SEALED</span>}</span>
      </div>
      <ProbabilityBar value={value} baseline={baseline} ticks={ticks} tone={tone} size="lg" onTick={(id) => onTick?.(highlight === id ? undefined : id)} />
    </div>
  );
}
