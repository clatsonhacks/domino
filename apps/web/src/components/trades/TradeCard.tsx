import Link from "next/link";
import { cn } from "@/lib/cn";
import { fmtDateTime, fmtPct, fmtPp, fmtProb } from "@/lib/format";
import type { TradeExecutionStatus, TradeView } from "@/lib/types";
import { HcsChip } from "../proof/HcsChip";
import { TxLink } from "../proof/TxLink";
import { StatusTag, type Tone } from "../primitives/StatusTag";
import { Tip } from "../primitives/Tooltip";

export type TradeStatusKey = TradeExecutionStatus | "decided";

/** Execution status of a trade. Falls back to the base fields for messages without `status`. */
export function tradeStatus(t: TradeView): TradeStatusKey {
  if (t.status) return t.status;
  if (t.action === "abstain") return "abstained";
  return t.txId ? "executed" : "decided";
}

export const TRADE_STATUS: Record<TradeStatusKey, { label: string; tone: Tone; filled?: boolean; rule: string; hint: string }> = {
  abstained: { label: "ABSTAINED", tone: "neutral", rule: "border-l-fg-400", hint: "No position: the reason is the decision." },
  dry_run: { label: "DRY RUN", tone: "amber", rule: "border-l-amber-400", hint: "Quoted and sized, nothing sent. The sim runs the trader in dry-run mode." },
  executed: { label: "EXECUTED", tone: "yes", filled: true, rule: "border-l-yes-400", hint: "Swap sent on Hedera." },
  scheduled: { label: "SCHEDULED · CO-SIGN", tone: "review", rule: "border-l-review-400", hint: "Above the single-signer limit: a scheduled transaction waits for a co-signer." },
  blocked: { label: "BLOCKED BY POLICY", tone: "no", rule: "border-l-no-400", hint: "The policy guard refused the transaction." },
  failed: { label: "FAILED", tone: "no", filled: true, rule: "border-l-no-400", hint: "Submitted but did not complete." },
  decided: { label: "DECIDED · NO TX", tone: "amber", rule: "border-l-amber-400", hint: "Decision posted without execution details." },
};

export const usd = (x: number) => `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * One desk decision (trade message). Abstains get the same weight as trades: the stated reason
 * is the point. Shows the edge the trader saw (consensus vs market/baseline), sizing and route.
 */
export function TradeCard({
  trade,
  topicId,
  chainId,
  chainTitle,
  emphasis = false,
}: {
  trade: TradeView;
  topicId: string;
  chainId?: string;
  chainTitle?: string;
  emphasis?: boolean;
}) {
  const abstain = trade.action === "abstain";
  const meta = TRADE_STATUS[tradeStatus(trade)];
  const tsMs = Number(trade.ts.split(".")[0]) * 1000;
  return (
    <article className={cn("@container rounded-[var(--radius-md)] border border-l-[3px] border-line-700 bg-ink-850 p-4", meta.rule)}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("font-mono text-[15px] font-semibold tracking-[0.06em]", abstain ? "text-fg-300" : trade.action === "buy" ? "text-yes-400" : "text-no-400")}>
            {trade.action.toUpperCase()}
          </span>
          {trade.sizeUsd !== undefined && trade.sizeUsd > 0 && <span className="data text-fg-100">{usd(trade.sizeUsd)}</span>}
          <Tip content={meta.hint}>
            <span tabIndex={0}>
              <StatusTag tone={meta.tone} filled={meta.filled}>
                {meta.label}
              </StatusTag>
            </span>
          </Tip>
          {trade.code && <span className="data-sm text-fg-400">{trade.code}</span>}
        </div>
        <span className="flex items-center gap-2">
          <HcsChip topicId={topicId} seq={trade.seq} ts={trade.ts} type="trade" />
          {trade.txId && <TxLink chain="hedera" kind="tx" value={trade.txId} label="tx" />}
          {trade.scheduleId && <TxLink chain="hedera" kind="tx" value={trade.scheduleId} label="schedule" />}
        </span>
      </header>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 @[34rem]:grid-cols-4">
        <Fact k="Consensus P" v={<>{fmtProb(trade.probability)} <span className="text-fg-400">({fmtPct(trade.probability)})</span></>} />
        <Fact k="Market / baseline" v={trade.marketProbability !== undefined ? fmtProb(trade.marketProbability) : "—"} />
        <Fact
          k="Edge"
          v={trade.edge !== undefined ? <span className={trade.edge > 0 ? "text-yes-400" : trade.edge < 0 ? "text-no-400" : "text-fg-300"}>{fmtPp(trade.edge)}</span> : "—"}
        />
        <Fact k="Target exposure" v={trade.targetExposureUsd !== undefined ? usd(trade.targetExposureUsd) : "—"} />
      </dl>

      {(trade.amountIn || trade.quotedOut || trade.route) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 data-sm text-fg-400">
          {trade.amountIn && (
            <span>
              in <span className="text-fg-300">{trade.amountIn}</span> {trade.tokenIn}
            </span>
          )}
          {trade.quotedOut && (
            <span>
              quoted <span className="text-fg-300">{trade.quotedOut}</span> {trade.tokenOut}
            </span>
          )}
          {trade.amountOutMin && (
            <span>
              min out <span className="text-fg-300">{trade.amountOutMin}</span>
            </span>
          )}
          {trade.route && <span>route {trade.route}</span>}
          {trade.dryRun && <span className="text-amber-400">dry run</span>}
          <span className="text-fg-500">(token base units)</span>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 data-sm text-fg-400">
        <span>{fmtDateTime(tsMs)}</span>
        <span>
          node <span className="text-fg-300">{trade.nodeId}</span>
        </span>
        {chainId && (
          <Link href={`/chains/${chainId}`} className="text-fg-300 underline-offset-2 hover:underline">
            {chainTitle ?? chainId}
          </Link>
        )}
      </div>
      <p className={cn("mt-3 text-fg-100", emphasis && abstain ? "font-display text-[22px] italic leading-8" : "body")}>
        {emphasis && abstain ? <>&ldquo;{trade.reason}&rdquo;</> : trade.reason}
      </p>
    </article>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="slug text-fg-400">{k}</dt>
      <dd className="data text-fg-100 tnum">{v}</dd>
    </div>
  );
}
