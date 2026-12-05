import type { AgentMessage, TopicRecord } from "@domino/hedera";

export interface AgentIdentity extends AgentMessage {
  registeredSeq: number;
  registeredAt: string;
}

/**
 * Agent directory from the registry topic. An identity counts only if the message was paid
 * by the account it names (self-registration), and the first valid one per agent id wins,
 * so nobody can re-point an agent id to another account later.
 */
export function buildDirectory(records: TopicRecord[]): Map<string, AgentIdentity> {
  const out = new Map<string, AgentIdentity>();
  const accounts = new Set<string>();
  for (const r of records) {
    const m = r.message;
    if (m.type !== "agent") continue;
    if (m.accountId !== r.payerAccountId) continue;
    if (out.has(m.agentId) || accounts.has(m.accountId)) continue;
    out.set(m.agentId, { ...m, registeredSeq: r.sequenceNumber, registeredAt: r.consensusTimestamp });
    accounts.add(m.accountId);
  }
  return out;
}

export function agentAccounts(dir: Map<string, AgentIdentity>): Record<string, string> {
  return Object.fromEntries([...dir.values()].map((a) => [a.agentId, a.accountId]));
}
