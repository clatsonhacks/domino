"use client";

import Link from "next/link";
import { useMemo } from "react";
import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { CalibrationPlot } from "@/components/agent/CalibrationPlot";
import { MiniChain } from "@/components/chain/MiniChain";
import { HashChip } from "@/components/proof/HashChip";
import { HcsChip } from "@/components/proof/HcsChip";
import { TxLink } from "@/components/proof/TxLink";
import { Check } from "@/components/primitives/Glyphs";
import { SkillValue, skillColor } from "@/components/primitives/SkillValue";
import { Sparkline } from "@/components/primitives/Sparkline";
import { StatusTag } from "@/components/primitives/StatusTag";
import { Tip } from "@/components/primitives/Tooltip";
import { Button, EmptyState, InlineBanner, Panel, Skeleton, SkeletonRows } from "@/components/shell/Panel";
import { useAgent, useTreasury } from "@/lib/api";
import { agentHue } from "@/lib/avatar";
import { cn } from "@/lib/cn";
import { cumulativeSkill, nodeState, splitSkill } from "@/lib/derive";
import { fmtDateTime, fmtSkill, fmtUnits } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import type { AgentDetailResponse } from "@/lib/types";

export function AgentScreen({ id }: { id: string }) {
  const q = useAgent(id);
  const treasury = useTreasury();
  const now = useNow(5000);
  const a = q.data;

  const heat = useMemo(() => {
    if (!a) return undefined;
    const types = Object.keys(a.byLinkType).sort((x, y) => (x.startsWith("root:") === y.startsWith("root:") ? 0 : x.startsWith("root:") ? -1 : 1));
    const cols = a.chains.slice().sort((x, y) => Date.parse(x.commitDeadline) - Date.parse(y.commitDeadline));
    return { types, cols };
  }, [a]);

  if (q.isError) {
    if (q.error.status === 404) return <EmptyState title={<>No agent <code className="font-mono text-[0.85em]">{id}</code>.</>} action={<Link href="/agents" className="slug text-amber-400">← All agents</Link>} />;
    return (
      <InlineBanner tone="error" action={<Button onClick={() => q.refetch()}>Retry</Button>}>
        {q.error.message}
      </InlineBanner>
    );
  }
  if (!a || !heat) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <div className="flex items-center gap-5">
          <Skeleton className="h-24 w-12" />
          <Skeleton className="h-10 w-80" />
        </div>
        <Skeleton className="h-20 w-full" />
        <SkeletonRows rows={8} />
      </div>
    );
  }

  const split = splitSkill(a.byLinkType);
  const hue = agentHue(a.agentId);
  const tr = treasury.data && treasury.data.configured ? treasury.data : undefined;
  const requests = tr?.requests.filter((r) => r.agentId === a.agentId) ?? [];
  const payeeRegistered = tr ? tr.vault.payees.some((p) => p.address.toLowerCase() === a.payee.toLowerCase()) : undefined;
  const held = requests.filter((r) => r.status === "pending" || r.status === "ready").reduce((s, r) => s + BigInt(r.amountUnits), 0n);
  const series = cumulativeSkill(a.history);
  const rationales = a.chains.flatMap((c) =>
    Object.entries(c.agent?.forecast?.rationale ?? {})
      .filter(([k]) => k !== "summary")
      .map(([nodeId, text]) => ({ chainId: c.chainId, nodeId, text })),
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 border-b border-line-700 pb-5 sm:flex-row sm:items-end">
        <AgentAvatar agentId={a.agentId} size={96} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 slug text-fg-400">
            <span style={{ color: hue }}>{a.role}</span>
            <span>·</span>
            <span>{a.agentId}</span>
            {a.accountId && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  payer <TxLink chain="hedera" kind="account" value={a.accountId} />
                </span>
              </>
            )}
            {a.payee && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  payee <TxLink chain="base" kind="address" value={a.payee} baseUrl={tr?.explorerBaseUrl} />
                  {payeeRegistered !== undefined && (
                    <StatusTag tone={payeeRegistered ? "yes" : "no"} icon={payeeRegistered ? <Check size={10} /> : undefined}>
                      {payeeRegistered ? "registered" : "not a payee"}
                    </StatusTag>
                  )}
                </span>
              </>
            )}
          </div>
          <h1 className="mt-1 display-lg text-fg-100">{a.name}</h1>
          {a.model && <p className="data-sm text-fg-400">model {a.model}</p>}
        </div>
      </header>

      <dl className="grid grid-cols-2 overflow-hidden rounded-[var(--radius-md)] border border-line-700 bg-ink-850 md:grid-cols-5">
        {[
          { k: "Skill", v: <SkillValue skill={a.totalSkill} nEff={a.scoredLinks} className="display-md" />, sub: `${fmtSkill(a.meanSkillPerLink)} per link` },
          { k: "Node skill", v: <SkillValue skill={split.node.skill} className="display-md" />, sub: `${split.node.n} root links` },
          { k: "Transmission", v: <SkillValue skill={split.transmission.skill} className="display-md" />, sub: `${split.transmission.n} links` },
          { k: "Scored links", v: <span className="display-md text-fg-100">{a.scoredLinks}</span>, sub: `${a.revealed}/${a.chains.length} chains revealed` },
          {
            k: "Earned",
            v: (
              <span className="display-md text-fg-100">
                {fmtUnits(a.earnedUnits)} <span className="slug text-fg-400">USDC</span>
              </span>
            ),
            sub: held > 0n ? `${fmtUnits(held.toString())} held in timelock` : "graded rewards (relay to treasury)",
          },
        ].map((s) => (
          <div key={s.k} className="border-b border-r border-line-700 p-4 last:border-r-0 md:border-b-0">
            <dt className="slug text-fg-400">{s.k}</dt>
            <dd className="mt-1">{s.v}</dd>
            <dd className="micro text-fg-400">{s.sub}</dd>
          </div>
        ))}
      </dl>

      <TrackRecordPanel agent={a} />

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Panel title="Per-link skill" slugRight={<span>cell = skill vs baseline on that chain · clamped ±0.25</span>}>
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-[2px]">
              <caption className="sr-only">Skill per link type per chain</caption>
              <thead>
                <tr>
                  <th scope="col" className="pr-3 text-left slug font-medium text-fg-400">Link type</th>
                  <th scope="col" className="pr-3 text-right slug font-medium text-fg-400">n · Σ</th>
                  {heat.cols.map((c) => (
                    <th key={c.chainId} scope="col" className="w-[22px] p-0">
                      <Tip content={`${c.chainId} · ${fmtDateTime(c.commitDeadline)}`}>
                        <Link href={`/chains/${c.chainId}`} className="block h-[22px] w-[22px] text-center micro text-fg-500 hover:text-fg-100">
                          {c.chainId.slice(-2)}
                        </Link>
                      </Tip>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["node", "transmission"] as const).map((grp) => {
                  const types = heat.types.filter((t) => t.startsWith("root:") === (grp === "node"));
                  if (!types.length) return null;
                  return [
                    <tr key={`h-${grp}`}>
                      <th colSpan={2 + heat.cols.length} scope="colgroup" className="pt-3 text-left slug font-medium text-fg-300">
                        {grp === "node" ? "NODE SKILL · is A likely?" : "TRANSMISSION SKILL · if A, how likely is B?"}
                      </th>
                    </tr>,
                    ...types.map((t) => (
                      <tr key={t}>
                        <th scope="row" className="pr-3 text-left data-sm font-normal text-fg-100">{t}</th>
                        <td className="pr-3 text-right data-sm text-fg-400">
                          {a.byLinkType[t]!.n} · <span className={a.byLinkType[t]!.skill >= 0 ? "text-yes-400" : "text-no-400"}>{fmtSkill(a.byLinkType[t]!.skill)}</span>
                        </td>
                        {heat.cols.map((c) => {
                          const l = c.agent?.links.find((x) => x.linkType === t);
                          const unrevealed = c.agent && !c.agent.revealed;
                          return (
                            <td key={c.chainId} className="p-0">
                              <Tip content={l ? `${c.chainId} · ${t} · log ${l.logScore.toFixed(3)} · skill ${fmtSkill(l.skill)} · P(outcome) ${l.probabilityOfOutcome.toFixed(3)}${unrevealed ? " · unrevealed: worst case" : ""}` : `${c.chainId} · ${t} · not scored`}>
                                <span
                                  tabIndex={0}
                                  className={cn("block size-[22px] rounded-[2px]", !l && "hatch-void")}
                                  style={{ background: l ? skillColor(l.skill) : undefined, outline: unrevealed ? "1px solid var(--color-no-400)" : undefined }}
                                  aria-label={l ? `${t} on ${c.chainId}: ${fmtSkill(l.skill)}` : `${t} on ${c.chainId}: not scored`}
                                />
                              </Tip>
                            </td>
                          );
                        })}
                      </tr>
                    )),
                  ];
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 micro text-fg-400">
              −0.25
              {["n4", "n3", "n2", "n1", "0", "p1", "p2", "p3", "p4"].map((k) => (
                <span key={k} className="inline-block h-2.5 w-4 rounded-[1px]" style={{ background: `var(--color-skill-${k})` }} />
              ))}
              +0.25 · hatched = not scored
            </div>
            <div className="flex items-center gap-2 micro text-fg-400">
              cumulative skill <Sparkline values={series} stroke={hue} zero width={160} />
            </div>
          </div>
        </Panel>
        <Panel title="Calibration" slugRight={<span>P(node) vs what happened · 10 bins</span>}>
          {a.calibration.length ? <CalibrationPlot bins={a.calibration} hue={hue} /> : <p className="body-sm text-fg-400">No revealed, resolved nodes yet.</p>}
        </Panel>
      </div>

      <Panel title="Commit / reveal history" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px]">
            <thead>
              <tr className="h-9 border-b border-line-700 text-left slug text-fg-400">
                <th scope="col" className="pl-4 font-medium">Chain</th>
                <th scope="col" className="font-medium">State</th>
                <th scope="col" className="font-medium">Commit</th>
                <th scope="col" className="font-medium">Hash</th>
                <th scope="col" className="font-medium">Reveal</th>
                <th scope="col" className="text-right font-medium">Links</th>
                <th scope="col" className="text-right font-medium">Skill</th>
                <th scope="col" className="text-right font-medium">Reward</th>
                <th scope="col" className="pr-4 pl-4 font-medium">Payout</th>
              </tr>
            </thead>
            <tbody>
              {a.chains
                .slice()
                .reverse()
                .map((c) => {
                  const ag = c.agent;
                  const pay = ag?.payouts.at(-1);
                  const deadlinePassed = now ? now >= Date.parse(c.commitDeadline) : true;
                  return (
                    <tr key={c.chainId} className={cn("h-11 border-b border-line-700 last:border-0", ag && !ag.revealed && deadlinePassed && c.phase !== "open" && "shadow-[inset_2px_0_0_var(--color-no-400)]")}>
                      <th scope="row" className="pl-4 text-left font-normal">
                        <Link href={`/chains/${c.chainId}`} className="data-sm text-fg-100 hover:underline">
                          {c.chainId}
                        </Link>
                      </th>
                      <td>
                        <MiniChain nodes={c.nodes.map((n) => ({ id: n.id, state: nodeState(n, now || Date.now()) }))} />
                      </td>
                      <td>{ag ? <HcsChip topicId={c.topicId} seq={ag.commitSeq} type="commit" /> : "—"}</td>
                      <td>{ag ? <HashChip hash={ag.commitHash} /> : "—"}</td>
                      <td>
                        {ag?.revealed ? (
                          <StatusTag tone="yes" icon={<Check size={10} />}>sha256 match</StatusTag>
                        ) : (
                          <StatusTag tone={c.phase === "graded" || c.phase === "final" ? "no" : "neutral"}>{c.phase === "graded" || c.phase === "final" ? "UNREVEALED · WORST-CASE" : "SEALED"}</StatusTag>
                        )}
                      </td>
                      <td className="text-right data-sm text-fg-300">{ag?.links.length ?? 0}</td>
                      <td className="text-right">{ag ? <SkillValue skill={ag.totalSkill} className="data-sm" /> : "—"}</td>
                      <td className="text-right data-sm text-fg-100">
                        {ag?.grade ? (
                          ag.grade.trackRecord ? (
                            <Tip content={`weight ${ag.grade.trackRecord.weight.toFixed(3)} from ${ag.grade.trackRecord.links} links, cumulative skill ${fmtSkill(ag.grade.trackRecord.skill)}`}>
                              <span tabIndex={0} className="underline decoration-dotted decoration-fg-500 underline-offset-4">{fmtUnits(ag.grade.rewardUnits)}</span>
                            </Tip>
                          ) : (
                            fmtUnits(ag.grade.rewardUnits)
                          )
                        ) : (
                          <span className="text-fg-500">—</span>
                        )}
                      </td>
                      <td className="pl-4 pr-4">
                        {pay ? (
                          <span className="inline-flex items-center gap-2">
                            <StatusTag tone={pay.status === "executed" ? "yes" : pay.status === "rejected" ? "no" : pay.status === "cancelled" ? "neutral" : "amber"} filled={pay.status === "executed" || pay.status === "rejected"}>
                              {pay.status}
                            </StatusTag>
                            {pay.evmTxHash && <TxLink chain="base" kind="tx" value={pay.evmTxHash} baseUrl={tr?.explorerBaseUrl} />}
                          </span>
                        ) : (
                          <span className="text-fg-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </Panel>

      {rationales.length > 0 && (
        <Panel title="Recent rationales · revealed on HCS">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {rationales
              .slice(-9)
              .reverse()
              .map((r, i) => (
                <blockquote key={i} className="border-l-2 pl-3" style={{ borderColor: hue }}>
                  <p className="body-sm text-fg-100">{r.text}</p>
                  <footer className="mt-1 micro text-fg-400">
                    <Link href={`/chains/${r.chainId}`} className="hover:underline">
                      {r.chainId}
                    </Link>{" "}
                    · {r.nodeId}
                  </footer>
                </blockquote>
              ))}
          </div>
        </Panel>
      )}
      <p className="micro text-fg-400">
        Skill = agent log score − baseline log score per resolved link. Small samples are noisy; unrevealed commits score the worst case on every resolved link.
      </p>
    </div>
  );
}

/** Minimum cumulative scored links before an agent's track record earns any reward weight. */
const MIN_TRACK_LINKS = 8;

/**
 * Rewards are split by shrunk cumulative track record, not by one chain's skill. Shows how far
 * the agent is from the minimum, its running skill, and the weight from its latest grade.
 */
function TrackRecordPanel({ agent: a }: { agent: AgentDetailResponse }) {
  const graded = a.chains
    .filter((c) => c.agent?.grade)
    .sort((x, y) => Date.parse(y.commitDeadline) - Date.parse(x.commitDeadline));
  const latest = graded.find((c) => c.agent?.grade?.trackRecord);
  const tr = latest?.agent?.grade?.trackRecord;
  const links = tr?.links ?? a.scoredLinks;
  const eligible = links >= MIN_TRACK_LINKS;
  const pct = Math.min(1, links / MIN_TRACK_LINKS);
  const zeroRewards = graded.filter((c) => c.agent!.grade!.rewardUnits === "0").length;
  return (
    <Panel title="Track record · reward weight" slugRight={<span>rewards split by shrunk cumulative skill · min {MIN_TRACK_LINKS} links</span>}>
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
        <div>
          <div className="slug text-fg-400">Scored links</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="display-md text-fg-100 tnum">{links}</span>
            <span className="data-sm text-fg-400">/ {MIN_TRACK_LINKS} minimum</span>
          </div>
          <div className="mt-2 flex gap-[3px]" role="meter" aria-valuemin={0} aria-valuemax={MIN_TRACK_LINKS} aria-valuenow={Math.min(links, MIN_TRACK_LINKS)} aria-label="Links toward the reward minimum">
            {Array.from({ length: MIN_TRACK_LINKS }, (_, i) => (
              <span key={i} className={cn("h-2 flex-1 rounded-[1px]", i < Math.round(pct * MIN_TRACK_LINKS) ? (eligible ? "bg-yes-400" : "bg-amber-400") : "bg-line-700")} />
            ))}
          </div>
          <p className="mt-2 micro text-fg-400">{eligible ? "Eligible: the track record is long enough to carry weight." : `${MIN_TRACK_LINKS - links} more graded links before any reward weight.`}</p>
        </div>
        <div>
          <div className="slug text-fg-400">Cumulative skill</div>
          <div className="mt-1">
            <SkillValue skill={tr?.skill ?? a.totalSkill} nEff={links} className="display-md" />
          </div>
          <p className="mt-2 micro text-fg-400">
            {fmtSkill(links ? (tr?.skill ?? a.totalSkill) / links : 0)} per link. Shrunk toward zero while the record is short, so one lucky chain cannot win the pool.
          </p>
        </div>
        <div>
          <div className="slug text-fg-400">Latest reward weight</div>
          {tr && latest ? (
            <>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="display-md text-fg-100 tnum">{tr.weight.toFixed(3)}</span>
                <HcsChip topicId={latest.topicId} seq={latest.agent!.grade!.seq} type="grade" />
              </div>
              <p className="mt-2 micro text-fg-400">
                From the grade on {latest.chainId}: {tr.links} links, skill {fmtSkill(tr.skill)}. The weight is posted in the grade message so anyone can recompute the split.
              </p>
            </>
          ) : (
            <p className="mt-2 body-sm text-fg-400">
              {graded.length
                ? `${graded.length} grades posted${zeroRewards ? `, ${zeroRewards} with zero reward` : ""}. The per-grade weight is in each grade message on HCS; this API does not serve it yet.`
                : "No grades yet."}
            </p>
          )}
        </div>
      </div>
    </Panel>
  );
}
