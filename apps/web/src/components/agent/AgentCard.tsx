import Link from "next/link";
import { agentHue } from "@/lib/avatar";
import { cumulativeSkill, splitSkill } from "@/lib/derive";
import { fmtSkill, fmtUnits } from "@/lib/format";
import type { AgentSummary } from "@/lib/types";
import { Sparkline } from "../primitives/Sparkline";
import { SkillValue } from "../primitives/SkillValue";
import { AgentAvatar } from "./AgentAvatar";

/** Dossier card: hue band, identity, skill split, cumulative skill sparkline, earnings. */
export function AgentCard({ agent }: { agent: AgentSummary }) {
  const split = splitSkill(agent.byLinkType);
  const series = cumulativeSkill(agent.history);
  return (
    <Link
      href={`/agents/${agent.agentId}`}
      className="group flex flex-col gap-3 rounded-[var(--radius-md)] border border-line-700 bg-ink-850 p-4 transition-colors duration-150 hover:border-line-600 hover:bg-ink-800"
      style={{ borderTop: `3px solid ${agentHue(agent.agentId)}` }}
    >
      <div className="flex items-start gap-3">
        <AgentAvatar agentId={agent.agentId} size={56} />
        <div className="min-w-0">
          <div className="slug text-fg-400">{agent.role}</div>
          <div className="title text-fg-100">{agent.name}</div>
          <div className="truncate data-sm text-fg-400">{agent.agentId}</div>
          {agent.model && <div className="truncate micro text-fg-500">{agent.model}</div>}
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 border-y border-line-700 py-2.5">
        <div>
          <dt className="slug text-fg-400">Skill</dt>
          <dd>
            <SkillValue skill={agent.totalSkill} nEff={agent.scoredLinks} className="text-[15px]" />
          </dd>
        </div>
        <div>
          <dt className="slug text-fg-400">Node</dt>
          <dd className="data-sm text-fg-300">{fmtSkill(split.node.skill)}</dd>
        </div>
        <div>
          <dt className="slug text-fg-400">Trans.</dt>
          <dd className="data-sm text-fg-300">{fmtSkill(split.transmission.skill)}</dd>
        </div>
      </dl>
      <div className="flex items-end justify-between gap-3">
        <div className="data-sm text-fg-400">
          {agent.scoredLinks} links · {agent.chains} chains
          <br />
          {agent.revealed}/{agent.chains} revealed
        </div>
        <Sparkline values={series} stroke={agentHue(agent.agentId)} zero label={`cumulative skill ${fmtSkill(series.at(-1) ?? 0)}`} />
      </div>
      <div className="flex items-center justify-between data-sm">
        <span className="text-fg-400">earned</span>
        <span className="text-fg-100">
          {fmtUnits(agent.earnedUnits)} <span className="slug text-fg-400">USDC</span>
        </span>
      </div>
    </Link>
  );
}
