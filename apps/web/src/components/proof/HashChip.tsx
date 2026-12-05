"use client";

import { cn } from "@/lib/cn";
import { fmtHash } from "@/lib/format";
import { useCopy } from "@/lib/hooks";
import { Tip } from "../primitives/Tooltip";

/** `9f3a…c21e`. Click copies the full value. */
export function HashChip({ hash, label, className }: { hash: string; label?: string; className?: string }) {
  const [copied, copy] = useCopy();
  return (
    <Tip content={<span className="break-all">{label ? `${label}: ` : ""}{hash}</span>}>
      <button
        type="button"
        onClick={() => copy(hash)}
        aria-label={`${label ?? "hash"} ${hash}, copy`}
        className={cn("inline-flex h-[18px] shrink-0 items-center gap-1 rounded-[2px] px-1 data-sm text-fg-300 hover:bg-ink-800 hover:text-fg-100", className)}
      >
        {label && <span className="slug text-fg-400">{label}</span>}
        <span className={cn(copied && "text-yes-400")}>{copied ? "copied" : fmtHash(hash)}</span>
      </button>
    </Tip>
  );
}
