"use client";

import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { messageTone } from "@/lib/derive";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { spring } from "@/lib/motion";
import type { ChainView, TimelineItem } from "@/lib/types";
import { AgentAvatar } from "../agent/AgentAvatar";
import { HcsChip } from "../proof/HcsChip";
import { Tip } from "../primitives/Tooltip";

const FILTERS = ["all", "commit", "reveal", "resolution", "grade", "payout", "trade", "rejected"] as const;
type Filter = (typeof FILTERS)[number];

/**
 * Newest-first HCS feed. Rejected messages are struck through with the ledger's reason.
 * Rows beyond the replay position are hidden (the timeline is part of the replayed state).
 */
export function HcsTimeline({
  view,
  uptoSeq,
  now,
  compact = false,
  onSelect,
  maxRows,
}: {
  view: ChainView;
  uptoSeq?: number;
  now: number;
  compact?: boolean;
  onSelect?(t: TimelineItem): void;
  maxRows?: number;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const rejected = useMemo(() => new Map(view.rejected.map((r) => [r.sequenceNumber, r.reason])), [view.rejected]);
  let rows = view.timeline.filter((t) => uptoSeq === undefined || t.seq <= uptoSeq);
  if (filter === "rejected") rows = rows.filter((t) => rejected.has(t.seq));
  else if (filter !== "all") rows = rows.filter((t) => t.type === filter);
  rows = rows.slice().reverse();
  if (maxRows) rows = rows.slice(0, maxRows);

  return (
    <div className="flex min-h-0 flex-col">
      {!compact && (
        <div role="radiogroup" aria-label="Filter messages" className="mb-2 flex flex-wrap gap-1">
          {FILTERS.filter((f) => f !== "rejected" || view.rejected.length > 0).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "h-6 rounded-[2px] border px-1.5 slug",
                filter === f ? "border-fg-500 bg-ink-750 text-fg-100" : "border-transparent text-fg-400 hover:text-fg-100",
                f === "rejected" && "text-no-400",
              )}
            >
              {f}
            </button>
          ))}
        </div>
      )}
      <ol className={cn("relative min-h-0 overflow-y-auto", !compact && "max-h-[460px]")} aria-label="HCS messages, newest first">
        <AnimatePresence initial={false}>
          {rows.map((t) => {
            const rej = rejected.get(t.seq);
            return (
              <motion.li
                key={t.seq}
                layout="position"
                initial={{ y: -12, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={spring.settle}
                className="border-b border-line-700 last:border-0"
              >
                <button
                  type="button"
                  onClick={onSelect ? () => onSelect(t) : undefined}
                  disabled={!onSelect}
                  className="grid w-full grid-cols-[auto_1fr_auto] items-start gap-x-2.5 px-1 py-1.5 text-left enabled:hover:bg-ink-800"
                >
                  <span className="flex items-center gap-2 pt-px">
                    <HcsChip topicId={view.topicId} seq={t.seq} ts={t.ts} type={t.type} tone={rej ? "var(--color-no-400)" : messageTone(t, view.nodes)} />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="slug" style={{ color: rej ? "var(--color-no-400)" : messageTone(t, view.nodes) }}>
                        {t.type}
                      </span>
                      {t.agentId ? (
                        <span className="inline-flex items-center gap-1 data-sm text-fg-300">
                          <AgentAvatar agentId={t.agentId} size={20} />
                          {t.agentId}
                        </span>
                      ) : t.type === "resolution" ? (
                        <span className="slug text-fg-400">RESOLVER</span>
                      ) : null}
                    </span>
                    {!compact && (
                      <span className={cn("block truncate data-sm text-fg-400", rej && "line-through decoration-no-400")} title={t.summary}>
                        {t.summary}
                      </span>
                    )}
                    {rej && <span className="block data-sm text-no-400">rejected: {rej}</span>}
                  </span>
                  <Tip content={`${fmtDateTime(t.tsMs)} · consensus ${t.ts} · payer ${t.payer}`}>
                    <span className="micro whitespace-nowrap pt-1 text-fg-400">{now ? fmtRelative(t.tsMs, now) : ""}</span>
                  </Tip>
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
        {rows.length === 0 && <li className="py-6 body-sm text-fg-400">No messages{filter !== "all" ? ` of type ${filter}` : ""} yet.</li>}
      </ol>
    </div>
  );
}
