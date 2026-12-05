"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { SkillScatter } from "@/components/agent/SkillScatter";
import { SkillValue } from "@/components/primitives/SkillValue";
import { Sparkline } from "@/components/primitives/Sparkline";
import { Button, EmptyState, InlineBanner, PageHeader, Panel, Segmented, Skeleton, SkeletonRows } from "@/components/shell/Panel";
import { useAgents } from "@/lib/api";
import { agentHue } from "@/lib/avatar";
import { cn } from "@/lib/cn";
import { bestLinkType, cumulativeSkill, splitSkill } from "@/lib/derive";
import { fmtSkill, fmtUnits } from "@/lib/format";
import type { AgentSummary } from "@/lib/types";

type Metric = "total" | "mean";

export function Leaderboard() {
  const q = useAgents();
  const [linkType, setLinkType] = useState<string>("all");
  const [metric, setMetric] = useState<Metric>("total");
  const types = useMemo(() => [...new Set((q.data ?? []).flatMap((a) => Object.keys(a.byLinkType)))].sort(), [q.data]);

  const rows = useMemo(() => {
    const view = (q.data ?? []).map((a): AgentSummary & { score: number; n: number } => {
      if (linkType === "all") return { ...a, score: metric === "total" ? a.totalSkill : a.meanSkillPerLink, n: a.scoredLinks };
      const t = a.byLinkType[linkType] ?? { n: 0, skill: 0 };
      return { ...a, score: metric === "total" ? t.skill : t.n ? t.skill / t.n : 0, n: t.n };
    });
    return view.sort((x, y) => y.score - x.score);
  }, [q.data, linkType, metric]);

  const baselineIdx = rows.findIndex((r) => r.score < 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        slug={<>BASELINE: EMPIRICAL BASE RATES · SKILL = LOG SCORE − BASELINE LOG SCORE</>}
        title="Leaderboard"
        actions={
          <>
            <Segmented label="Metric" value={metric} onChange={setMetric} options={[{ value: "total", label: "TOTAL" }, { value: "mean", label: "PER LINK" }]} />
            <label className="inline-flex h-8 items-center gap-2 rounded-[var(--radius-sm)] border border-line-600 px-2 slug text-fg-400">
              Link type
              <select value={linkType} onChange={(e) => setLinkType(e.target.value)} className="bg-transparent data-sm text-fg-100">
                <option value="all">all</option>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
      />
      {q.isError && (
        <InlineBanner tone="error" action={<Button onClick={() => q.refetch()}>Retry</Button>}>
          {q.error.message}
        </InlineBanner>
      )}

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Panel title="Node skill vs transmission skill" slugRight={<span>mean per scored link · ellipse ∝ 1/√n</span>}>
          {q.data ? q.data.length ? <SkillScatter agents={q.data} /> : <EmptyState title="Nobody scored yet." /> : <Skeleton className="h-[360px] w-full" />}
        </Panel>
        <Panel title="Notes">
          <ul className="flex flex-col gap-3 body-sm text-fg-300">
            <li>Copying the baseline earns exactly 0. The pinned BASELINE row is the bar to beat.</li>
            <li>
              <span className="text-fg-100">Node skill</span> scores the root event (&ldquo;is A likely?&rdquo;). <span className="text-fg-100">Transmission skill</span> scores each link given its parent&apos;s realised outcome (&ldquo;if A, how likely is B?&rdquo;). A miss upstream does not erase credit downstream.
            </li>
            <li>Rows with fewer than 10 scored links are dimmed: not enough to claim skill.</li>
            <li>Unrevealed commits score the worst case (log 1e-4) on every resolved link.</li>
            <li>Rankings show raw skill, so small samples are noisy. Rewards are different: each grade splits the pool by shrunk cumulative track record, and agents with fewer than 8 scored links get no weight.</li>
          </ul>
        </Panel>
      </div>

      <Panel title="Rankings" bodyClassName="p-0">
        {q.isLoading ? (
          <div className="p-4">
            <SkeletonRows rows={6} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px]">
              <thead>
                <tr className="h-10 border-b border-line-700 text-left slug text-fg-400">
                  <th scope="col" className="w-14 pl-4 font-medium">Rank</th>
                  <th scope="col" className="font-medium">Agent</th>
                  <th scope="col" className="text-right font-medium">{metric === "total" ? "Skill" : "Skill / link"}</th>
                  <th scope="col" className="text-right font-medium">Node</th>
                  <th scope="col" className="text-right font-medium">Trans.</th>
                  <th scope="col" className="text-right font-medium">Links</th>
                  <th scope="col" className="pl-6 font-medium">Best link type</th>
                  <th scope="col" className="text-right font-medium">Earned</th>
                  <th scope="col" className="pl-6 pr-4 font-medium">Trend</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const s = splitSkill(r.byLinkType);
                  const best = bestLinkType(r.byLinkType);
                  const row = (
                    <tr key={r.agentId} className={cn("h-10 border-b border-line-700 hover:bg-ink-800", r.n < 10 && "opacity-55")} title={r.n < 10 ? "Not enough graded links to claim skill" : undefined}>
                      <td className="pl-4 data text-fg-300">{i + 1}</td>
                      <th scope="row" className="text-left font-normal">
                        <Link href={`/agents/${r.agentId}`} className="flex items-center gap-2 hover:underline">
                          <AgentAvatar agentId={r.agentId} size={28} />
                          <span className="data text-fg-100">{r.name}</span>
                          <span className="micro text-fg-400">{r.agentId}</span>
                        </Link>
                      </th>
                      <td className="text-right">
                        <SkillValue skill={r.score} />
                      </td>
                      <td className="text-right data-sm text-fg-300">{fmtSkill(s.node.skill)}</td>
                      <td className="text-right data-sm text-fg-300">{fmtSkill(s.transmission.skill)}</td>
                      <td className="text-right data-sm text-fg-300">{r.n}</td>
                      <td className="pl-6 data-sm text-fg-300">{best ? `${best.linkType} ${fmtSkill(best.mean)}` : "—"}</td>
                      <td className="text-right data-sm text-fg-100">{fmtUnits(r.earnedUnits)}</td>
                      <td className="pl-6 pr-4">
                        <Sparkline values={cumulativeSkill(r.history)} stroke={agentHue(r.agentId)} zero width={96} height={20} />
                      </td>
                    </tr>
                  );
                  return i === baselineIdx ? [<BaselineRow key="baseline" />, row] : row;
                })}
                {(baselineIdx === -1 || rows.length === 0) && <BaselineRow />}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function BaselineRow() {
  return (
    <tr className="h-10 border-y border-line-600 bg-ink-900/60">
      <td className="pl-4 data text-fg-400">—</td>
      <th scope="row" className="text-left font-normal">
        <span className="slug text-fg-300">BASELINE</span> <span className="micro text-fg-400">empirical base rates</span>
      </th>
      <td className="text-right data text-fg-300">0.000</td>
      <td className="text-right data-sm text-fg-400">0.000</td>
      <td className="text-right data-sm text-fg-400">0.000</td>
      <td className="text-right data-sm text-fg-400">—</td>
      <td className="pl-6 data-sm text-fg-400">—</td>
      <td className="text-right data-sm text-fg-400">—</td>
      <td className="pl-6 pr-4">
        <span className="block h-px w-24 bg-fg-500" />
      </td>
    </tr>
  );
}
