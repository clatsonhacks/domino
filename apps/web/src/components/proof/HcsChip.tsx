"use client";

import { cn } from "@/lib/cn";
import { MESSAGE_TONE } from "@/lib/derive";
import { hashscan } from "@/lib/explorers";
import { fmtDateTime } from "@/lib/format";
import { Tip } from "../primitives/Tooltip";

/** `HCS #47` with a type dot. Links to the message on HashScan (by consensus timestamp) or the topic. */
export function HcsChip({
  topicId,
  seq,
  ts,
  type,
  className,
  tone,
}: {
  topicId: string;
  seq: number;
  ts?: string;
  type?: string;
  className?: string;
  tone?: string;
}) {
  const href = ts ? hashscan.message(ts) : hashscan.topic(topicId);
  const dot = tone ?? (type ? MESSAGE_TONE[type] : undefined);
  const tsMs = ts ? Number(ts.split(".")[0]) * 1000 : undefined;
  return (
    <Tip
      content={
        <span className="flex flex-col gap-0.5">
          <span>topic {topicId} · seq {seq}</span>
          {type && <span className="text-fg-400">{type}</span>}
          {tsMs && <span className="text-fg-400">consensus {fmtDateTime(tsMs)} ({ts})</span>}
          <span className="text-fg-400">open on HashScan</span>
        </span>
      }
    >
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-[2px] border border-line-600 px-1.5 data-sm text-fg-300 transition-colors hover:border-fg-500 hover:text-fg-100",
          className,
        )}
      >
        {dot && <span aria-hidden className="size-1.5 rounded-full" style={{ background: dot }} />}
        <span className="text-[11px]">HCS</span> #{seq}
      </a>
    </Tip>
  );
}
