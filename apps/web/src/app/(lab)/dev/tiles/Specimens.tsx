"use client";

import { useState } from "react";
import { DominoChain } from "@/components/chain/DominoChain";
import { DominoTile, PipFace } from "@/components/chain/DominoTile";
import { MiniChain } from "@/components/chain/MiniChain";
import { ReplayScrubber, useReplay } from "@/components/chain/ReplayScrubber";
import { ProbabilityBar } from "@/components/primitives/ProbabilityBar";
import { InlineBanner, PageHeader, Panel } from "@/components/shell/Panel";
import { FIXTURE_CHAIN } from "@/fixtures/chain";
import { NODE_STATE_LABEL, replayAt, type PipCount } from "@/lib/derive";
import { useNow, useReducedMotionPref } from "@/lib/hooks";
import type { NodeState } from "@/lib/types";

const STATES: NodeState[] = ["scheduled", "open", "awaiting", "resolved_yes", "resolved_no", "invalid", "needs_review"];

/** Component specimens rendered from the synthetic fixture. Not linked from the navigation. */
export function Specimens() {
  const now = useNow(1000);
  const reduce = useReducedMotionPref();
  const view = FIXTURE_CHAIN;
  const ctl = useReplay(view, { autoplay: false });
  const replay = replayAt(view, ctl.index, now || Date.parse(view.commitDeadline));
  const [sel, setSel] = useState<string>();
  const node = view.nodes[1]!;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader slug="DEV · /dev/tiles" title="Component specimens" />
      <InlineBanner tone="sim">SYNTHETIC FIXTURE. Everything on this page comes from src/fixtures and is not live or recorded data.</InlineBanner>

      <Panel title="Tile states">
        <div className="flex flex-wrap items-end gap-6 p-2">
          {STATES.map((s) => (
            <figure key={s} className={s === "resolved_yes" ? "flex flex-col items-start gap-2" : "flex flex-col items-center gap-2"} style={{ minWidth: s === "resolved_yes" ? 296 : undefined }}>
              <DominoTile
                node={{ ...node, status: s === "resolved_yes" || s === "resolved_no" ? "resolved" : s === "needs_review" ? "needs_review" : s === "invalid" ? "invalid" : "pending", outcome: s === "resolved_yes" }}
                state={s}
                width={96}
                probability={0.63}
                now={now}
                resolutionSeq={13}
                motionMode="settle"
                reduceMotion={reduce}
                selected={sel === s}
                onSelect={() => setSel(s)}
              />
              <figcaption className="slug text-fg-400">{NODE_STATE_LABEL[s]}</figcaption>
            </figure>
          ))}
          <figure className="flex flex-col items-center gap-2">
            <DominoTile node={node} state="open" width={96} sealed now={now} motionMode="none" reduceMotion={reduce} />
            <figcaption className="slug text-fg-400">Sealed</figcaption>
          </figure>
        </div>
      </Panel>

      <Panel title="Pip faces · round(p × 6)">
        <div className="flex flex-wrap gap-6 p-2">
          {([0, 1, 2, 3, 4, 5, 6] as PipCount[]).map((n) => (
            <figure key={n} className="flex flex-col items-center gap-2">
              <span className="rounded-[var(--radius-sm)] bg-bone-200 p-1">
                <PipFace value={n} size={56} animate={false} />
              </span>
              <figcaption className="data-sm text-fg-400">{n}</figcaption>
            </figure>
          ))}
        </div>
      </Panel>

      <Panel title="Mini chains and probability bars">
        <div className="flex flex-col gap-4 p-2">
          <MiniChain nodes={STATES.slice(0, 5).map((s, i) => ({ id: `n${i}`, state: s }))} size={1.6} />
          <div className="max-w-md">
            <ProbabilityBar value={0.72} previous={0.48} baseline={0.6} tone="taken" ticks={[{ id: "a", value: 0.55, hue: "var(--color-amber-400)", label: "agent a" }]} />
          </div>
          <div className="max-w-md">
            <ProbabilityBar value={0.18} tone="dimmed" />
          </div>
        </div>
      </Panel>

      <Panel title="Chain stage + replay (fixture)">
        <div className="relative rounded-[var(--radius-sm)] bg-grid p-4">
          <DominoChain view={view} replay={replay} variant="full" now={now} animate={ctl.animate} reduceMotion={reduce} />
        </div>
        <div className="mt-3">
          <ReplayScrubber view={view} ctl={ctl} isLiveChain={false} />
        </div>
      </Panel>
    </div>
  );
}
