import Link from "next/link";
import { cn } from "@/lib/cn";
import { sourceSymbol } from "@/lib/derive";
import { fmtSkill, fmtUnits } from "@/lib/format";
import type { ChainView } from "@/lib/types";
import { AgentAvatar } from "../agent/AgentAvatar";
import { HcsChip } from "../proof/HcsChip";
import { TxLink } from "../proof/TxLink";
import { skillColor, skillTextClass } from "../primitives/SkillValue";
import { StatusTag, type Tone } from "../primitives/StatusTag";

const PAYOUT_TONE: Record<string, Tone> = { requested: "amber", approved: "amber", executed: "yes", rejected: "no", cancelled: "neutral" };

/** Agents × links skill grid with total, reward and the treasury echo for each grade. */
export function AgentChainScoreTable({ view, uptoSeq, resolved }: { view: ChainView; uptoSeq: number; resolved?: Set<string> }) {
  const agents = view.agents.filter((a) => a.agentId !== "baseline" && a.links.length > 0);
  if (agents.length === 0) return <p className="body-sm text-fg-400">No links graded yet. Skill appears as each link&apos;s child node resolves.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px]">
        <caption className="sr-only">Skill vs baseline per agent and link</caption>
        <thead>
          <tr className="border-b border-line-700 text-left slug text-fg-400">
            <th scope="col" className="py-2 pr-3 font-medium">Agent</th>
            {view.nodes.map((n) => (
              <th key={n.id} scope="col" className="px-1 text-center font-medium">
                {n.parent === null ? sourceSymbol(n.source) : `${sourceSymbol(view.nodes.find((p) => p.id === n.parent)!.source)}→${sourceSymbol(n.source)}`}
              </th>
            ))}
            <th scope="col" className="px-2 text-right font-medium">Total skill</th>
            <th scope="col" className="px-2 text-right font-medium">Reward</th>
            <th scope="col" className="pl-2 text-left font-medium">Payout</th>
          </tr>
        </thead>
        <tbody>
          {agents.map((a) => {
            const graded = a.grade && a.grade.seq <= uptoSeq;
            const latestPayout = a.payouts.filter((p) => p.seq <= uptoSeq).at(-1);
            return (
              <tr key={a.agentId} className={cn("h-10 border-b border-line-700", !a.revealed && "shadow-[inset_2px_0_0_var(--color-no-400)]")}>
                <th scope="row" className="py-1 pr-3 text-left font-normal">
                  <Link href={`/agents/${a.agentId}`} className="flex items-center gap-2 hover:underline">
                    <AgentAvatar agentId={a.agentId} size={20} />
                    <span className="data-sm text-fg-100">{a.name}</span>
                    {!a.revealed && <span className="slug text-no-400">UNREVEALED · WORST-CASE</span>}
                  </Link>
                </th>
                {view.nodes.map((n) => {
                  const l = !resolved || resolved.has(n.id) ? a.links.find((x) => x.nodeId === n.id) : undefined;
                  const voidParent = n.parent && view.nodes.find((p) => p.id === n.parent)?.status === "invalid";
                  return (
                    <td key={n.id} className="px-1 py-1">
                      <div
                        className={cn("grid h-7 min-w-14 place-items-center rounded-[2px] data-sm", voidParent && "hatch-void")}
                        style={{ background: l ? skillColor(l.skill) : undefined, color: l && Math.abs(l.skill) > 0.12 ? "var(--color-ink-900)" : "var(--color-fg-100)" }}
                        title={l ? `log score ${l.logScore.toFixed(3)} · skill ${fmtSkill(l.skill)} · P(outcome) ${l.probabilityOfOutcome.toFixed(3)}` : voidParent ? "parent void" : "not scored"}
                      >
                        {l ? fmtSkill(l.skill) : voidParent ? "⊘" : "—"}
                      </div>
                    </td>
                  );
                })}
                <td className={cn("px-2 text-right data", skillTextClass(a.totalSkill))}>{fmtSkill(a.totalSkill)}</td>
                <td className="px-2 text-right data text-fg-100">
                  {graded ? (
                    <span className="inline-flex items-center gap-2">
                      {fmtUnits(a.grade!.rewardUnits)} <span className="slug text-fg-400">USDC</span>
                      <HcsChip topicId={view.topicId} seq={a.grade!.seq} type="grade" />
                    </span>
                  ) : (
                    <span className="slug text-fg-400">PROVISIONAL</span>
                  )}
                </td>
                <td className="pl-2">
                  {latestPayout ? (
                    <span className="inline-flex items-center gap-2">
                      <StatusTag tone={PAYOUT_TONE[latestPayout.status] ?? "neutral"} filled={latestPayout.status === "executed" || latestPayout.status === "rejected"}>
                        {latestPayout.status}
                      </StatusTag>
                      {latestPayout.evmTxHash && <TxLink chain="base" kind="tx" value={latestPayout.evmTxHash} />}
                      {latestPayout.detail && <span className="data-sm text-no-400">{latestPayout.detail}</span>}
                      <Link href="/treasury" className="slug text-fg-400 hover:text-fg-100">
                        TREASURY →
                      </Link>
                    </span>
                  ) : graded && a.grade!.rewardUnits !== "0" ? (
                    <span className="slug text-fg-400">AWAITING REQUEST</span>
                  ) : (
                    <span className="slug text-fg-500">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
