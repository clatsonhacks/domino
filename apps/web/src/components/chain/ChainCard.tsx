"use client";

import Link from "next/link";
import { cn } from "@/lib/cn";
import { PHASE_LABEL, nextEvent, nodeState, phaseGroup } from "@/lib/derive";
import { fmtCountdown, fmtPct } from "@/lib/format";
import type { ChainListItem } from "@/lib/types";
import { LiveDot } from "../primitives/LiveDot";
import { MiniChain } from "./MiniChain";

/** Compact chain summary for lists: title, phase, MiniChain, next event, leaf probability. */
export function ChainCard({ chain, now, size = "md" }: { chain: ChainListItem; now: number; size?: "md" | "lg" }) {
  const group = phaseGroup(chain, now);
  const nxt = nextEvent(chain, now);
  const states = chain.nodes.map((n) => ({ id: n.id, state: nodeState(n, now) }));
  const openIdx = states.findIndex((s) => s.state === "open" || s.state === "awaiting");
  const leaf = chain.nodes[chain.nodes.length - 1];
  const leafP = leaf ? chain.probabilities?.[leaf.id] : undefined;
  return (
    <Link
      href={`/chains/${chain.chainId}`}
      className={cn(
        "group flex flex-col gap-3 rounded-[var(--radius-md)] border border-line-700 bg-ink-850 p-4 transition-colors duration-150 hover:border-line-600 hover:bg-ink-800",
        size === "lg" && "p-5",
      )}
    >
      <div className="flex items-center justify-between gap-2 slug">
        <span className="flex items-center gap-1.5 text-fg-400">
          {group === "live" && <LiveDot tone="live" />}
          <span className={group === "live" ? "text-amber-400" : undefined}>{group === "live" ? "LIVE" : group === "upcoming" ? "UPCOMING" : PHASE_LABEL[chain.phase]}</span>
          {openIdx >= 0 && <span>· NODE {openIdx + 1}/{chain.nodes.length}</span>}
        </span>
        <span className="text-fg-400">#{chain.lastSeq}</span>
      </div>
      <div className={cn("font-display leading-snug text-fg-100", size === "lg" ? "text-[26px]" : "text-[19px]")}>{chain.title}</div>
      <div className="flex items-end justify-between gap-3">
        <MiniChain nodes={states} size={size === "lg" ? 1.4 : 1} />
        {leafP !== undefined && (
          <span className="text-right">
            <span className="block slug text-fg-400">{leaf!.id}</span>
            <span className="font-display text-[22px] leading-none text-fg-100 tnum">{fmtPct(leafP, { resolved: leaf!.status === "resolved" })}</span>
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 data-sm text-fg-400">
        <span>
          {chain.agents} sealed · {chain.revealed} revealed
        </span>
        {nxt && now ? (
          <span>
            {nxt.label} in <span className="text-fg-100 tnum">{fmtCountdown(nxt.atMs - now)}</span>
          </span>
        ) : null}
      </div>
    </Link>
  );
}
