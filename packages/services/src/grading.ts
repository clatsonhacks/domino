import {
  scoreForecast,
  scoreUnrevealed,
  skillVsBaseline,
  type ChainForecast,
  type ChainScore,
  type ChainSpec,
  type Outcomes,
} from "@domino/core";
import type { ChainLedger, GradeMessage, TopicRecord } from "@domino/hedera";

export interface AgentGrade {
  agentId: string;
  revealed: boolean;
  score: ChainScore;
  links: { nodeId: string; linkType: string; logScore: number; skill: number }[];
  totalSkill: number;
}

/** Uniform 0.5 forecast, used as the reference only if the baseline agent never revealed. */
export function uniformForecast(spec: ChainSpec, agentId = "uniform"): ChainForecast {
  const links: ChainForecast["links"] = {};
  for (const n of spec.nodes) if (n.parent !== null) links[n.id] = { pGivenParent: 0.5, pGivenNotParent: 0.5 };
  return { chainId: spec.id, agentId, root: { p: 0.5 }, links };
}

/**
 * Score every committed agent on the realised path so far (intermediate or final).
 * Revealed forecasts are scored per link; committed-but-unrevealed agents score worst-case.
 */
export function gradeLedger(ledger: ChainLedger, baselineAgentId: string, outcomes: Outcomes = ledger.outcomes): {
  baseline: ChainForecast;
  baselineIsUniform: boolean;
  grades: AgentGrade[];
} {
  const spec = ledger.spec;
  const baseEntry = ledger.agents.find((a) => a.agentId === baselineAgentId && a.forecast);
  const baseline = baseEntry?.forecast ?? uniformForecast(spec);
  const baseScore = scoreForecast(spec, baseline, outcomes);
  const grades = ledger.agents
    .filter((a) => a.agentId !== baselineAgentId)
    .map((a) => {
      const score = a.forecast ? scoreForecast(spec, a.forecast, outcomes) : scoreUnrevealed(spec, a.agentId, outcomes);
      const skills = skillVsBaseline(score, baseScore);
      const links = score.links.map((l, i) => ({
        nodeId: l.nodeId,
        linkType: l.linkType,
        logScore: l.logScore,
        skill: skills[i]!.skill,
      }));
      return { agentId: a.agentId, revealed: !!a.forecast, score, links, totalSkill: links.reduce((s, l) => s + l.skill, 0) };
    });
  return { baseline, baselineIsUniform: !baseEntry, grades };
}

/**
 * Split a reward pool among agents in proportion to positive total skill.
 * Integer base units; any rounding remainder stays in the pool.
 */
export function splitRewards(grades: AgentGrade[], poolUnits: bigint): Map<string, bigint> {
  const pos = grades.map((g) => ({ id: g.agentId, w: g.revealed && g.totalSkill > 0 ? BigInt(Math.floor(g.totalSkill * 1e6)) : 0n }));
  const total = pos.reduce((s, x) => s + x.w, 0n);
  const out = new Map<string, bigint>();
  for (const x of pos) out.set(x.id, total > 0n ? (poolUnits * x.w) / total : 0n);
  return out;
}

/** Every node has a final status: resolved, or invalid (needs_review is not final). */
export function isFinal(ledger: ChainLedger): boolean {
  const invalid = new Set(ledger.unresolved.filter((u) => u.reason.startsWith("invalid")).map((u) => u.nodeId));
  return ledger.spec.nodes.every((n) => n.id in ledger.outcomes || invalid.has(n.id));
}

export function gradeMessages(ledger: ChainLedger, grades: AgentGrade[], rewards: Map<string, bigint>): GradeMessage[] {
  return grades.map((g) => ({
    type: "grade",
    chainId: ledger.spec.id,
    agentId: g.agentId,
    total: g.score.total,
    links: g.links,
    rewardUnits: (rewards.get(g.agentId) ?? 0n).toString(),
  }));
}

/** Grades already on the topic from the grader account. */
export function postedGrades(records: TopicRecord[], graderAccountId: string): { seq: number; grade: GradeMessage }[] {
  return records
    .filter((r) => r.message.type === "grade" && r.payerAccountId === graderAccountId)
    .map((r) => ({ seq: r.sequenceNumber, grade: r.message as GradeMessage }));
}
