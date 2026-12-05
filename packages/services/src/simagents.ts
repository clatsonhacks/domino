import { createHash } from "node:crypto";
import type { ChainSpec } from "@domino/core";
import type { Critique, EvidencePack, ForecastDraft, ForecastModel, ResearchBrief } from "@domino/agents";
import type { AgentProfile } from "@domino/agents";
import type { GradeMessage, PayoutMessage } from "@domino/hedera";
import type { PayoutRelay } from "./domino.js";
import type { TreasuryRequest, TreasuryStatus } from "./treasury-contract.js";

/**
 * Simulation-only agents: deterministic forecasters with different styles, so the local
 * network produces varied, scoreable forecasts without an LLM. Never used on testnet.
 */
interface Persona {
  /** How much of the empirical link gap the agent believes (1 = all of it). */
  trustLinks: number;
  /** Shrink root toward 0.5 (0 = none). */
  rootShrink: number;
  /** Per-agent random tilt, in probability units. */
  tilt: number;
  style: string;
}

const PERSONAS: Record<string, Persona> = {
  "policy-hawk": { trustLinks: 0.5, rootShrink: 0.3, tilt: 0.06, style: "under-reacts to links, leans on the root's base rate" },
  "rates-desk": { trustLinks: 1.0, rootShrink: 0.0, tilt: 0.04, style: "takes the empirical transmission at face value" },
  "fx-macro": { trustLinks: 1.3, rootShrink: 0.1, tilt: 0.08, style: "amplifies dollar transmission" },
  "crypto-flow": { trustLinks: 0.9, rootShrink: 0.05, tilt: 0.1, style: "trades crypto momentum around the empirical rate" },
};

const clamp = (p: number) => Math.min(0.97, Math.max(0.03, p));
function jitter(key: string): number {
  const h = createHash("sha256").update(key).digest();
  return (h.readUInt32BE(0) / 0xffffffff) * 2 - 1;
}

export class SimForecastModel implements ForecastModel {
  async research(profile: AgentProfile): Promise<ResearchBrief> {
    return { text: `simulated agent (${PERSONAS[profile.id]?.style ?? "default"})`, sources: [] };
  }

  async draft(
    profile: AgentProfile,
    spec: ChainSpec,
    ev: EvidencePack,
    _r: ResearchBrief,
    _now: Date,
    revision?: { previous: ForecastDraft; critique: string },
  ): Promise<ForecastDraft> {
    const p = PERSONAS[profile.id] ?? { trustLinks: 1, rootShrink: 0, tilt: 0.05, style: "default" };
    if (revision) {
      // Revision: move 40% of the way back toward the empirical rates the critic pointed at.
      const base = this.empirical(spec, ev);
      return {
        ...revision.previous,
        root: { p: clamp(revision.previous.root.p * 0.6 + base.root * 0.4), reasoning: `${revision.previous.root.reasoning} Revised toward base rate after critique.` },
        links: revision.previous.links.map((l) => {
          const b = base.links[l.nodeId]!;
          return {
            ...l,
            pGivenParent: clamp(l.pGivenParent * 0.6 + b.gp * 0.4),
            pGivenNotParent: clamp(l.pGivenNotParent * 0.6 + b.gnp * 0.4),
            reasoning: `${l.reasoning} Pulled toward the empirical rate after critique.`,
          };
        }),
        confidence: "medium",
      };
    }
    const base = this.empirical(spec, ev);
    const t = (k: string) => p.tilt * jitter(`${spec.id}:${profile.id}:${k}`);
    const root = clamp(base.root * (1 - p.rootShrink) + 0.5 * p.rootShrink + t("root"));
    return {
      root: { p: root, reasoning: `Base rate ${(base.root * 100).toFixed(0)}%; ${p.style}.` },
      links: Object.entries(base.links).map(([nodeId, b]) => {
        const mid = (b.gp + b.gnp) / 2;
        const half = ((b.gp - b.gnp) / 2) * p.trustLinks;
        return {
          nodeId,
          pGivenParent: clamp(mid + half + t(`${nodeId}:gp`)),
          pGivenNotParent: clamp(mid - half + t(`${nodeId}:gnp`)),
          reasoning: `Empirical ${(b.gp * 100).toFixed(0)}% vs ${(b.gnp * 100).toFixed(0)}%; believes ${Math.round(p.trustLinks * 100)}% of the gap.`,
        };
      }),
      summary: `Simulated ${profile.name} agent: ${p.style}.`,
      confidence: p.trustLinks > 1 ? "high" : "medium",
    };
  }

  async critique(_spec: ChainSpec, ev: EvidencePack, drafts: { agentId: string; draft: ForecastDraft }[]): Promise<Critique> {
    const emp = new Map(ev.links.map((l) => [l.nodeId, l]));
    return {
      overall: "Simulated critic: flags link gaps far from the empirical transmission.",
      reviews: drafts.map((d) => {
        const issues = d.draft.links
          .map((l) => {
            const e = emp.get(l.nodeId);
            const eg = e?.pGivenParent && e.pGivenNotParent ? e.pGivenParent.p - e.pGivenNotParent.p : 0;
            const g = l.pGivenParent - l.pGivenNotParent;
            return Math.abs(g - eg) > 0.2
              ? { nodeId: l.nodeId, severity: "major" as const, comment: `gap ${(g * 100).toFixed(0)}pp vs empirical ${(eg * 100).toFixed(0)}pp` }
              : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);
        return { agentId: d.agentId, verdict: issues.length ? ("revise" as const) : ("sound" as const), issues };
      }),
    };
  }

  private empirical(spec: ChainSpec, ev: EvidencePack) {
    const root = spec.nodes.find((n) => n.parent === null)!;
    const node = new Map(ev.nodes.map((n) => [n.nodeId, n]));
    const links: Record<string, { gp: number; gnp: number }> = {};
    for (const l of ev.links) {
      const u = node.get(l.nodeId)?.baseRate?.p ?? 0.5;
      links[l.nodeId] = { gp: l.pGivenParent?.p ?? u, gnp: l.pGivenNotParent?.p ?? u };
    }
    return { root: node.get(root.id)?.baseRate?.p ?? 0.5, links };
  }
}

/**
 * Simulated governed treasury: delayed path with a short timelock, a per-payout cap that
 * rejects oversize grades the way PayoutVault's OverPayoutCap does, and one payout per grade.
 */
export class SimTreasury implements PayoutRelay {
  private readonly requests = new Map<string, TreasuryRequest>();
  private spentInEpoch = 0n;
  private epochStart = Date.now();

  constructor(
    private readonly opts = {
      timelockSec: 180,
      perPayoutCapUnits: 8_000_000n,
      epochCapUnits: 200_000_000n,
      balanceUnits: 1_000_000_000n,
      epochSec: 86_400,
    },
  ) {}

  private hash(s: string) {
    return `0x${createHash("sha256").update(s).digest("hex")}`;
  }

  /** Advance timelocks: requests whose release time passed are approved and executed. */
  private settle(now = Date.now()) {
    if (now - this.epochStart > this.opts.epochSec * 1000) {
      this.epochStart = now;
      this.spentInEpoch = 0n;
    }
    for (const r of this.requests.values()) {
      if (r.status !== "pending" || !r.releaseAt || Date.parse(r.releaseAt) > now) continue;
      const amt = BigInt(r.amountUnits);
      if (amt > this.opts.perPayoutCapUnits) Object.assign(r, { status: "rejected", reason: "OverPayoutCap", executeTxHash: this.hash(`${r.id}:x`) });
      else if (this.spentInEpoch + amt > this.opts.epochCapUnits) Object.assign(r, { status: "rejected", reason: "OverEpochCap", executeTxHash: this.hash(`${r.id}:x`) });
      else {
        this.spentInEpoch += amt;
        this.opts.balanceUnits -= amt;
        Object.assign(r, { status: "completed", executeTxHash: this.hash(`${r.id}:x`) });
      }
    }
  }

  async relay(grades: { topicId: string; seq: number; grade: GradeMessage; payee: string }[]): Promise<PayoutMessage[]> {
    this.settle();
    const now = Date.now();
    for (const g of grades) {
      const id = this.hash(`${g.topicId}:${g.seq}`).slice(0, 18);
      if (this.requests.has(id)) continue;
      this.requests.set(id, {
        id,
        agentId: g.grade.agentId,
        payee: g.payee,
        amountUnits: g.grade.rewardUnits,
        hcsTopicId: g.topicId,
        gradeSeq: g.seq,
        status: "pending",
        requestedAt: new Date(now).toISOString(),
        releaseAt: new Date(now + this.opts.timelockSec * 1000).toISOString(),
        requestTxHash: this.hash(`${id}:req`),
      });
    }
    return grades.map((g) => {
      const r = [...this.requests.values()].find((x) => x.hcsTopicId === g.topicId && x.gradeSeq === g.seq)!;
      const status: PayoutMessage["status"] =
        r.status === "completed" ? "executed" : r.status === "rejected" ? "rejected" : r.status === "cancelled" ? "cancelled" : "requested";
      return {
        type: "payout",
        chainId: g.grade.chainId,
        agentId: g.grade.agentId,
        gradeSeq: g.seq,
        status,
        amountUnits: r.amountUnits,
        evmTxHash: r.executeTxHash ?? r.requestTxHash,
        detail: r.reason ? `simulated vault revert: ${r.reason}` : "simulated",
      };
    });
  }

  async status(payees: { address: string; agentId?: string }[]): Promise<TreasuryStatus> {
    this.settle();
    const now = Date.now();
    return {
      configured: true,
      simulated: true,
      network: "sim",
      explorerBaseUrl: "https://sepolia.basescan.org",
      account: {
        address: "0x5170000000000000000000000000000000000b10",
        timelockSec: this.opts.timelockSec,
        roles: [
          { role: "OWNER", holder: "0x0000000000000000000000000000000000000001" },
          { role: "BROADCASTER (relayer)", holder: "0x0000000000000000000000000000000000000002" },
          { role: "RECOVERY", holder: "0x0000000000000000000000000000000000000003" },
        ],
        allowlist: [{ target: "PayoutVault", selector: "0x8c0b1f9e", signature: "payout(address,uint256,string,uint64)" }],
      },
      vault: {
        address: "0x5170000000000000000000000000000000000a17",
        token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        tokenSymbol: "USDC",
        decimals: 6,
        balanceUnits: this.opts.balanceUnits.toString(),
        perPayoutCapUnits: this.opts.perPayoutCapUnits.toString(),
        epochCapUnits: this.opts.epochCapUnits.toString(),
        epochSpentUnits: this.spentInEpoch.toString(),
        epochEndsAt: new Date(this.epochStart + this.opts.epochSec * 1000).toISOString(),
        payees,
      },
      requests: [...this.requests.values()]
        .map((r) => (r.status === "pending" && r.releaseAt && Date.parse(r.releaseAt) <= now ? { ...r, status: "ready" as const } : r))
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
    };
  }
}
