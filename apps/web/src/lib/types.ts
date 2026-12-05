/**
 * Wire types for the Domino read API (packages/services/src/api.ts + readmodel.ts +
 * treasury-contract.ts). They are copied here, not imported, because @domino/services is a
 * Node package and must never enter the browser bundle. Pure types from @domino/core and
 * @domino/hedera/browser are imported directly.
 */
import type { ChainForecast, ChainSpec, Outcomes } from "@domino/core";
import type { ChainLedger, PayoutMessage, ResolutionMessage, TradeMessage } from "@domino/hedera/browser";

export type { ChainForecast, ChainSpec, Outcomes };

export type ChainNodeSpec = ChainSpec["nodes"][number];
export type NodeSource = ChainNodeSpec["source"];

export interface TimelineItem {
  seq: number;
  ts: string;
  tsMs: number;
  payer: string;
  type: "register" | "commit" | "reveal" | "resolution" | "grade" | "trade" | "payout" | "agent" | (string & {});
  agentId?: string;
  nodeId?: string;
  summary: string;
}

export type NodeStatus = "pending" | "open" | "awaiting" | "resolved" | "invalid" | "needs_review";

export interface NodeView {
  id: string;
  label: string;
  parent: string | null;
  linkType: string;
  source: NodeSource;
  window: { start: string; end: string };
  status: NodeStatus;
  outcome?: boolean;
  detail?: string;
  resolutionSeq?: number;
  evidence?: ResolutionMessage["evidence"];
}

export interface AgentLinkScore {
  nodeId: string;
  linkType: string;
  logScore: number;
  skill: number;
  probabilityOfOutcome: number;
}

export interface AgentChainView {
  agentId: string;
  name: string;
  role: string;
  commitSeq: number;
  commitHash: string;
  revealed: boolean;
  forecast?: ChainForecast;
  links: AgentLinkScore[];
  totalSkill: number;
  /** trackRecord is in the GradeMessage but not yet in the read model; rendered when present. */
  grade?: { seq: number; rewardUnits: string; trackRecord?: TrackRecord };
  payouts: (PayoutMessage & { seq: number })[];
}

export interface ProbabilityFrame {
  afterSeq: number | null;
  outcomes: Outcomes;
  probabilities: Record<string, number>;
}

export interface RoundAgentTranscript {
  agentId: string;
  research?: { text: string; sources: { url: string; title?: string }[] };
  initial?: { summary?: string; confidence?: string };
  review?: { agentId: string; verdict: "sound" | "revise"; issues: { nodeId: string; severity: "minor" | "major"; comment: string }[] };
  final?: { summary?: string; confidence?: string };
  forecast?: ChainForecast;
  revisions: { nodeId: string; field: "p" | "pGivenParent" | "pGivenNotParent"; before: number; after: number }[];
  abstained?: string;
}

export interface RoundView {
  agents: RoundAgentTranscript[];
  critique?: {
    reviews: { agentId: string; verdict: "sound" | "revise"; issues: { nodeId: string; severity: "minor" | "major"; comment: string }[] }[];
    overall: string;
  };
  evidence?: unknown;
  disagreement?: Record<string, number>;
  startedAt: string;
  finishedAt: string;
}

/** How a trader decision ended (packages/trader/src/messages.ts ExecutionStatus). */
export type TradeExecutionStatus = "abstained" | "dry_run" | "executed" | "scheduled" | "blocked" | "failed";

/**
 * TradeMessage plus the optional audit fields the registered trader posts
 * (packages/trader/src/messages.ts TraderTradeMessage). All extras are optional: older or
 * third-party trade messages only carry the base fields.
 */
export type TraderTradeMessage = TradeMessage & {
  code?: string;
  status?: TradeExecutionStatus;
  marketProbability?: number;
  edge?: number;
  sizeUsd?: number;
  targetExposureUsd?: number;
  quotedOut?: string;
  amountOutMin?: string;
  route?: "immediate" | "scheduled";
  scheduleId?: string;
  dryRun?: boolean;
};

export type TradeView = TraderTradeMessage & { seq: number; ts: string };

/** Cumulative track record a grade's reward weight came from (GradeMessage.trackRecord). */
export interface TrackRecord {
  links: number;
  skill: number;
  weight: number;
}

export type ChainPhase = "open" | "sealed" | "resolving" | "final" | "graded";

export interface ChainView {
  chainId: string;
  title: string;
  topicId: string;
  specHash: string;
  commitDeadline: string;
  phase: ChainPhase;
  spec: ChainSpec;
  nodes: NodeView[];
  agents: AgentChainView[];
  consensus?: { source: "desk" | "revealed"; forecast: ChainForecast; frames: ProbabilityFrame[] };
  round?: RoundView;
  trades: TradeView[];
  timeline: TimelineItem[];
  rejected: ChainLedger["rejected"];
}

/** GET /api/chains item and the SSE `chain` event payload. */
export interface ChainListItem {
  chainId: string;
  title: string;
  topicId: string;
  phase: ChainPhase;
  commitDeadline: string;
  nodes: { id: string; label: string; status: NodeStatus; outcome?: boolean; window: { start: string; end: string } }[];
  agents: number;
  revealed: number;
  probabilities?: Record<string, number>;
  lastSeq: number;
}

export interface AgentSummary {
  agentId: string;
  name: string;
  role: string;
  accountId: string;
  payee: string;
  model?: string;
  chains: number;
  revealed: number;
  scoredLinks: number;
  totalSkill: number;
  meanSkillPerLink: number;
  byLinkType: Record<string, { n: number; skill: number }>;
  calibration: { bin: number; n: number; meanPredicted: number; observedRate: number }[];
  earnedUnits: string;
  history: { chainId: string; totalSkill: number; rewardUnits?: string }[];
}

/** GET /api/agents/:id returns the summary with `chains` (a count) replaced by per-chain entries. */
export type AgentDetailResponse = Omit<AgentSummary, "chains"> & {
  chains: (ChainListItem & { agent?: AgentChainView })[];
};

export type TradeListItem = TradeView & { topicId: string; chainTitle: string };

export interface Health {
  ok: boolean;
  network: string;
  registryTopic?: string;
}

/* ---------- Treasury (packages/services/src/treasury-contract.ts) ---------- */

export interface TreasuryRequest {
  id: string;
  agentId?: string;
  payee: string;
  amountUnits: string;
  hcsTopicId: string;
  gradeSeq: number;
  status: "pending" | "ready" | "completed" | "cancelled" | "rejected";
  requestedAt: string;
  releaseAt?: string;
  requestTxHash?: string;
  executeTxHash?: string;
  /** PayoutVault custom error for rejections, e.g. "OverPayoutCap", "NotPayee", "AlreadyPaid". */
  reason?: string;
}

export interface TreasuryStatus {
  configured: true;
  simulated?: boolean;
  network: "base-sepolia" | "sim";
  explorerBaseUrl: string;
  account: {
    address: string;
    timelockSec: number;
    roles: { role: string; holder: string }[];
    allowlist: { target: string; selector: string; signature: string }[];
  };
  vault: {
    address: string;
    token: string;
    tokenSymbol: string;
    decimals: number;
    balanceUnits: string;
    perPayoutCapUnits: string;
    epochCapUnits: string;
    epochSpentUnits: string;
    epochEndsAt: string;
    payees: { address: string; agentId?: string }[];
  };
  requests: TreasuryRequest[];
}

export type TreasuryStatusResponse = TreasuryStatus | { configured: false };

/* ---------- UI-side derived types ---------- */

export type NodeState = "scheduled" | "open" | "awaiting" | "resolved_yes" | "resolved_no" | "invalid" | "needs_review";
