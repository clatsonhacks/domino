import {
  AbstractPolicy,
  type PostParamsNormalizationParams,
  type PreToolExecutionParams,
} from "@hashgraph/hedera-agent-kit";
import type { RiskLimits } from "./config.js";
import type { Side } from "./saucerswap.js";

/** The swap a transaction would perform, as the guard sees it after parameter normalisation. */
export interface ProposedSwap {
  side: Side;
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  quotedOut: bigint;
  amountOutMin: bigint;
  notionalUsd: number;
  scheduled: boolean;
  deadlineSec: number;
}

/** Live state the guard re-reads at check time (not the state the policy saw). */
export interface GuardState {
  killSwitch: boolean;
  exposureUsd: number;
  dailyPnlUsd: number;
  nowSec: number;
}

export interface GuardConfig {
  limits: RiskLimits;
  /** Token ids the trader may swap (WHBAR and USDC). */
  allowlist: string[];
  /** Only spender allowed for token approvals. */
  routerId: string;
  /** USDC token id and decimals, to bound approval sizes. */
  usdcTokenId: string;
  usdcDecimals: number;
  /** Longest permitted router deadline / schedule expiry, seconds from now. */
  maxDeadlineSec: number;
}

const EPS = 1e-6;

/** Pure re-check of every limit for a proposed swap. Returns the list of violations (empty = allowed). */
export function checkSwap(swap: ProposedSwap, cfg: GuardConfig, state: GuardState): string[] {
  const L = cfg.limits;
  const v: string[] = [];
  if (state.killSwitch || L.killSwitch) v.push("kill switch is on");
  if (!cfg.allowlist.includes(swap.tokenIn)) v.push(`tokenIn ${swap.tokenIn} is not allowlisted`);
  if (!cfg.allowlist.includes(swap.tokenOut)) v.push(`tokenOut ${swap.tokenOut} is not allowlisted`);
  if (swap.tokenIn === swap.tokenOut) v.push("tokenIn equals tokenOut");
  if (swap.amountIn <= 0n) v.push("amountIn must be positive");
  if (!(swap.notionalUsd > 0) || !Number.isFinite(swap.notionalUsd)) v.push("notional must be a positive number");
  if (swap.notionalUsd > L.maxNotionalPerTradeUsd + EPS) {
    v.push(`notional $${swap.notionalUsd.toFixed(2)} exceeds max per trade $${L.maxNotionalPerTradeUsd.toFixed(2)}`);
  }
  const after = state.exposureUsd + (swap.side === "buy" ? swap.notionalUsd : -swap.notionalUsd);
  const increases = Math.abs(after) > Math.abs(state.exposureUsd) + EPS;
  if (increases && Math.abs(after) > L.maxPositionUsd + EPS) {
    v.push(`position would be $${after.toFixed(2)}, beyond max $${L.maxPositionUsd.toFixed(2)}`);
  }
  if (increases && state.dailyPnlUsd <= -L.dailyLossLimitUsd) {
    v.push(`daily loss limit hit ($${state.dailyPnlUsd.toFixed(2)}); only risk-reducing trades allowed`);
  }
  if (swap.amountOutMin <= 0n) v.push("amountOutMin must be positive (unprotected swap)");
  else if (swap.quotedOut <= 0n) v.push("quote must be positive");
  else if (swap.amountOutMin > swap.quotedOut) v.push("amountOutMin exceeds the quote");
  else {
    const slipBps = Number(((swap.quotedOut - swap.amountOutMin) * 10_000n) / swap.quotedOut);
    if (slipBps > L.maxSlippageBps) v.push(`slippage ${slipBps}bps exceeds max ${L.maxSlippageBps}bps`);
  }
  if (!swap.scheduled && swap.notionalUsd > L.coSignThresholdUsd + EPS) {
    v.push(`notional $${swap.notionalUsd.toFixed(2)} is above the $${L.coSignThresholdUsd.toFixed(2)} co-sign threshold and must be scheduled`);
  }
  if (swap.deadlineSec <= state.nowSec) v.push("deadline is in the past");
  if (swap.deadlineSec > state.nowSec + cfg.maxDeadlineSec) v.push(`deadline is more than ${cfg.maxDeadlineSec}s away`);
  return v;
}

/** Pure check for a token-allowance approval the trader is about to grant. */
export function checkApproval(
  params: { spenderAccountId?: string; ownerAccountId?: string; tokenApprovals?: { tokenId: string; amount: number }[] },
  cfg: GuardConfig,
  state: Pick<GuardState, "killSwitch">,
): string[] {
  const v: string[] = [];
  if (state.killSwitch || cfg.limits.killSwitch) v.push("kill switch is on");
  if (params.spenderAccountId !== cfg.routerId) v.push(`spender ${params.spenderAccountId} is not the SaucerSwap router ${cfg.routerId}`);
  for (const a of params.tokenApprovals ?? []) {
    if (!cfg.allowlist.includes(a.tokenId)) v.push(`token ${a.tokenId} is not allowlisted`);
    // Approvals are sized to one trade; bound USDC approvals by the per-trade cap plus 1%.
    if (a.tokenId === cfg.usdcTokenId && a.amount > cfg.limits.maxNotionalPerTradeUsd * 1.01) {
      v.push(`approval of ${a.amount} USDC exceeds one trade's cap`);
    }
  }
  if (!params.tokenApprovals || params.tokenApprovals.length === 0) v.push("no token approvals given");
  return v;
}

export const DOMINO_SWAP_TOOL = "domino_saucerswap_swap_tool";
export const DOMINO_QUOTE_TOOL = "domino_saucerswap_quote_tool";
export const APPROVE_TOKEN_ALLOWANCE_TOOL = "approve_token_allowance_tool";

/** What the swap tool's normaliser must expose for the guard. */
export interface GuardedParams {
  guard: ProposedSwap;
}

/**
 * Agent Kit policy hook: re-checks every risk limit after Agent Kit has normalised the tool's
 * parameters and before the transaction is built or signed. Throwing here aborts the tool (Agent
 * Kit's BaseTool catches it and returns raw.status = "ERROR"), so nothing reaches the network.
 *
 * State is fetched from `state()` at check time, so a kill switch flipped or a fill recorded
 * after the decision is still honoured.
 */
export class TradeGuardPolicy extends AbstractPolicy {
  name = "Domino trade guard";
  description = "Re-checks kill switch, per-trade and position caps, daily loss, slippage, allowlist and co-sign routing before any swap or approval";
  relevantTools = [DOMINO_SWAP_TOOL, APPROVE_TOKEN_ALLOWANCE_TOOL];
  /** Violations from the most recent check (empty if it passed). */
  lastViolations: string[] = [];

  constructor(
    private readonly cfg: GuardConfig,
    private readonly state: () => GuardState | Promise<GuardState>,
  ) {
    super();
  }

  protected override async shouldBlockPreToolExecution(_p: PreToolExecutionParams, _method: string): Promise<boolean> {
    const s = await this.state();
    if (s.killSwitch || this.cfg.limits.killSwitch) {
      this.lastViolations = ["kill switch is on"];
      return true;
    }
    return false;
  }

  /** Violations for a normalised call, without throwing. */
  async violations(params: PostParamsNormalizationParams, method: string): Promise<string[]> {
    const s = await this.state();
    if (method === DOMINO_SWAP_TOOL) {
      const n = params.normalisedParams as Partial<GuardedParams> | undefined;
      if (!n?.guard) return ["swap parameters carry no guard data"];
      return checkSwap(n.guard, this.cfg, s);
    }
    if (method === APPROVE_TOKEN_ALLOWANCE_TOOL) return checkApproval(params.rawParams ?? {}, this.cfg, s);
    return [];
  }

  // Overrides the default so the thrown error names each violated limit.
  override async preToolExecutionHook(params: PreToolExecutionParams, method: string): Promise<void> {
    if (!this.appliesToMethod(method)) return;
    this.lastViolations = [];
    if (await this.shouldBlockPreToolExecution(params, method)) {
      throw new Error(`Action ${method} blocked by policy: ${this.name}: ${this.lastViolations.join("; ")}`);
    }
  }

  override async postParamsNormalizationHook(params: PostParamsNormalizationParams, method: string): Promise<void> {
    if (!this.appliesToMethod(method)) return;
    const v = await this.violations(params, method);
    this.lastViolations = v;
    if (v.length > 0) throw new Error(`Action ${method} blocked by policy: ${this.name}: ${v.join("; ")}`);
  }
}
