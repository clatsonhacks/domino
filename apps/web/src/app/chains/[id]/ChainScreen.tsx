"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AgentChainScoreTable } from "@/components/chain/AgentChainScoreTable";
import { DominoChain, StageSkeleton } from "@/components/chain/DominoChain";
import { HcsTimeline } from "@/components/chain/HcsTimeline";
import { LinkInspector } from "@/components/chain/LinkInspector";
import { PythEvidence } from "@/components/chain/PythEvidence";
import { ReplayScrubber, useReplay } from "@/components/chain/ReplayScrubber";
import { HashChip } from "@/components/proof/HashChip";
import { HcsChip } from "@/components/proof/HcsChip";
import { TxLink } from "@/components/proof/TxLink";
import { VerifyDrawer } from "@/components/proof/VerifyDrawer";
import { LiveDot } from "@/components/primitives/LiveDot";
import { StatusTag } from "@/components/primitives/StatusTag";
import { useFocusSymbols } from "@/components/shell/focus";
import { Button, EmptyState, InlineBanner, Panel, SkeletonRows } from "@/components/shell/Panel";
import { TradeCard } from "@/components/trades/TradeCard";
import { useChain, useHealth } from "@/lib/api";
import { cn } from "@/lib/cn";
import { PHASE_LABEL, isResolvedState, replayAt, sourceDirection, sourceSymbol } from "@/lib/derive";
import { fmtCountdown, fmtDateTime, fmtPct, fmtTime } from "@/lib/format";
import { useNow, useReducedMotionPref } from "@/lib/hooks";

export function ChainScreen({ id }: { id: string }) {
  const q = useChain(id);
  const health = useHealth();
  const now = useNow(1000);
  const reduce = useReducedMotionPref();
  const view = q.data;
  const ctl = useReplay(view);
  const [selected, setSelected] = useState<string | undefined>();
  const [highlight, setHighlight] = useState<string | undefined>();
  const [verify, setVerify] = useState<{ open: boolean; agentId?: string }>({ open: false });
  const [deciding, setDeciding] = useState(0);
  const [help, setHelp] = useState(false);
  const setFocus = useFocusSymbols((s) => s.set);

  const replay = useMemo(() => (view ? replayAt(view, ctl.index, now || Date.now()) : undefined), [view, ctl.index, now]);

  // Default selection: the first live/awaiting node, else the last resolved one, else the root.
  const defaultSel = useMemo(() => {
    if (!view || !replay) return undefined;
    const live = replay.nodes.find((n) => n.state === "open" || n.state === "awaiting");
    if (live) return live.id;
    const resolved = replay.nodes.filter((n) => isResolvedState(n.state) || n.state === "invalid");
    return resolved.at(-1)?.id ?? view.nodes[0]?.id;
  }, [view, replay]);
  const selId = selected ?? defaultSel;
  const selNode = view?.nodes.find((n) => n.id === selId);

  // Ticker focus + live document title.
  useEffect(() => {
    if (!view) return;
    setFocus(view.nodes.map((n) => sourceSymbol(n.source)));
    return () => setFocus([]);
  }, [view, setFocus]);
  useEffect(() => {
    if (!view || !replay) return;
    const leaf = view.nodes[view.nodes.length - 1];
    const p = leaf ? replay.probabilities?.[leaf.id] : undefined;
    const st = leaf ? replay.nodes.find((n) => n.id === leaf.id)?.state : undefined;
    const dir = leaf ? sourceDirection(leaf.source) : undefined;
    const head =
      leaf && st && isResolvedState(st)
        ? `${sourceSymbol(leaf.source)} ${st === "resolved_yes" ? "HAPPENED" : "MISSED"}`
        : leaf && p !== undefined
          ? `${dir === "down" ? "▼" : "▲"} ${sourceSymbol(leaf.source)} ${fmtPct(p)}`
          : "SEALED";
    document.title = `${head} · ${view.chainId} · Domino`;
  }, [view, replay]);

  // Keyboard: Space play/pause, [ ] step, L live, ? help.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [role=dialog]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " " && !t.closest("button, a, [role=slider]")) {
        e.preventDefault();
        ctl.togglePlay();
      } else if (e.key === "[") ctl.step(-1);
      else if (e.key === "]") ctl.step(1);
      else if (e.key.toLowerCase() === "l") ctl.goLive();
      else if (e.key === "?") setHelp(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctl]);

  if (q.isError) {
    if (q.error.status === 404) {
      return (
        <EmptyState
          title={<>No chain <code className="font-mono text-[0.85em]">{id}</code> on the registry.</>}
          body="It may not be registered yet, or the id is mistyped."
          action={<Link href="/chains" className="slug text-amber-400 hover:underline">← All chains</Link>}
        />
      );
    }
    return (
      <InlineBanner tone="error" action={<Button onClick={() => q.refetch()}>Retry</Button>}>
        Could not load chain {id}: {q.error.message}
      </InlineBanner>
    );
  }

  if (!view || !replay) return <ChainSkeleton />;

  const deadline = Date.parse(view.commitDeadline);
  const sim = health.data?.network === "sim";
  const isLiveChain = view.phase !== "graded" && view.phase !== "final";
  const tradesAt = view.trades.filter((t) => t.seq <= replay.atSeq).slice().reverse();
  const resolvedSet = new Set(replay.nodes.filter((n) => isResolvedState(n.state)).map((n) => n.id));

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-col gap-3 border-b border-line-700 pb-5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 slug text-fg-400">
          <span className="text-fg-300">{view.chainId}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1">
            REGISTERED <HcsChip topicId={view.topicId} seq={view.timeline[0]?.seq ?? 1} ts={view.timeline[0]?.ts} type="register" />
          </span>
          <span aria-hidden>·</span>
          <HashChip hash={view.specHash} label="SPEC" />
          <span aria-hidden>·</span>
          <span>
            COMMIT DEADLINE {fmtTime(deadline)}{" "}
            {now ? (now >= deadline ? <span className="text-fg-500">(passed)</span> : <span className="text-amber-400">in {fmtCountdown(deadline - now)}</span>) : null}
          </span>
          <span aria-hidden>·</span>
          <TxLink chain="hedera" kind="topic" value={view.topicId} label={`topic ${view.topicId}`} />
        </div>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <h1 className="display-lg max-w-[28ch] text-fg-100">{view.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <StatusTag tone={view.phase === "graded" ? "yes" : view.phase === "open" ? "amber" : "neutral"} filled={view.phase === "graded"}>
              {PHASE_LABEL[view.phase]}
            </StatusTag>
            <span className="inline-flex h-8 items-center gap-2 rounded-[var(--radius-sm)] border border-line-600 px-2.5 slug text-fg-300" title="Which probabilities the stage shows">
              CONSENSUS:
              <span className="text-fg-100">{view.consensus ? (view.consensus.source === "revealed" ? "REVEALED MEAN" : "DESK") : "SEALED"}</span>
            </span>
            <Button onClick={() => setVerify({ open: true })}>Verify a reveal</Button>
            <Button onClick={() => setHelp(true)} title="Keyboard shortcuts">?</Button>
          </div>
        </div>
      </header>

      {sim && (
        <InlineBanner tone="sim">
          <span className="slug text-amber-400">SIMULATION</span> · This chain runs on the local simulation network: synthetic topic ids, Pyth-shaped prints and 2-minute windows. HashScan links will not resolve.
        </InlineBanner>
      )}
      {replay.hindsight && (
        <InlineBanner tone="warn">
          Probabilities on the stage are the revealed mean, shown in hindsight. At HCS #{replay.atSeq} every forecast was still sealed; they became public at HCS #{replay.consensusPublicSeq}.
        </InlineBanner>
      )}

      {/* Stage */}
      <section aria-label="Chain stage" className="relative rounded-[var(--radius-md)] border border-line-700 bg-ink-850">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-grid" />
        <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-line-700 px-4 py-2 slug text-fg-400">
          <span className="flex items-center gap-2">
            {ctl.live ? (
              <>
                <LiveDot tone={isLiveChain ? "live" : "ok"} /> {isLiveChain ? "LIVE" : "FINAL STATE"}
              </>
            ) : (
              <span className="text-amber-400">REPLAY · {view.chainId}</span>
            )}
            <span>· {view.nodes.length} NODES · {replay.committed} SEALED · {replay.revealed} REVEALED</span>
          </span>
          <span>{view.consensus ? `P shown = ${view.consensus.source === "revealed" ? "revealed mean" : "desk working forecast"}` : "No consensus published yet: tiles show SEALED"}</span>
        </div>
        <div className="relative px-4 pb-4 pt-6 md:px-6">
          <DominoChain
            view={view}
            replay={replay}
            variant="full"
            now={now}
            animate={ctl.animate}
            reduceMotion={reduce}
            selectedNodeId={selId}
            onSelectNode={setSelected}
            highlightAgent={highlight}
            onHighlightAgent={setHighlight}
            onToppleComplete={() => setDeciding((k) => k + 1)}
          />
        </div>
        <div className="relative border-t border-line-700 px-4 py-3">
          <ReplayScrubber view={view} ctl={ctl} isLiveChain={isLiveChain} />
        </div>
      </section>

      {/* Panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <Panel title={selNode ? `Inspector · ${selNode.id}` : "Inspector"} className="lg:col-span-2 xl:col-span-5" slugRight={selNode && <span>{selNode.linkType}</span>}>
          {selNode ? (
            <LinkInspector
              view={view}
              node={selNode}
              replay={replay}
              animate={ctl.animate}
              highlightAgent={highlight}
              onHighlightAgent={setHighlight}
              onVerify={(agentId) => setVerify({ open: true, agentId })}
            />
          ) : (
            <p className="body-sm text-fg-400">Select a tile.</p>
          )}
        </Panel>
        <Panel title="HCS timeline" className="xl:col-span-4" slugRight={<TxLink chain="hedera" kind="topic" value={view.topicId} />}>
          <HcsTimeline
            view={view}
            uptoSeq={replay.atSeq}
            now={now}
            onSelect={(t) => {
              const i = view.timeline.findIndex((x) => x.seq === t.seq);
              if (i >= 0) ctl.seek(i);
              if (t.nodeId) setSelected(t.nodeId);
              if (t.agentId && t.agentId !== "baseline") setHighlight(t.agentId);
            }}
          />
        </Panel>
        <div className="flex flex-col gap-4 xl:col-span-3">
          <Panel title="Desk" slugRight={<Link href="/trades" className="hover:text-fg-100">All trades →</Link>}>
            <div className="relative overflow-hidden">
              {deciding > 0 && (
                <div key={deciding} className="motion-scanline pointer-events-none absolute inset-x-0 z-10 h-px bg-amber-400 animate-scanline" aria-hidden />
              )}
              {tradesAt.length === 0 ? (
                <p className="body-sm text-fg-400">
                  The desk hasn&apos;t acted on this chain yet. It sizes before the root event and re-decides on every resolution.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {tradesAt.slice(0, 3).map((t, i) => (
                    <TradeCard key={t.seq} trade={t} topicId={view.topicId} emphasis={i === 0} />
                  ))}
                </div>
              )}
            </div>
          </Panel>
          <Panel title={selNode ? `Evidence · ${sourceSymbol(selNode.source)}` : "Evidence"}>
            {selNode ? <PythEvidence node={{ ...selNode, ...(resolvedSet.has(selNode.id) || replay.nodes.find((n) => n.id === selNode.id)?.state === "invalid" ? {} : { evidence: undefined, detail: undefined, status: "pending" as const }) }} /> : null}
          </Panel>
        </div>
      </div>

      <Panel title="Grades · skill vs baseline per link" slugRight={<span>log score − baseline log score · positive beats the baseline</span>}>
        <AgentChainScoreTable view={view} uptoSeq={replay.atSeq} resolved={resolvedSet} />
      </Panel>

      {view.round && (
        <Panel title="Forecasting round" slugRight={<span className="flex items-center gap-2">OPERATOR TRANSCRIPT <StatusTag tone="neutral">OFF-CHAIN</StatusTag></span>}>
          <div className="grid gap-6 md:grid-cols-[2fr_1fr]">
            <div className="flex flex-col gap-3">
              {view.round.critique?.overall && (
                <blockquote className="border-l-2 border-line-600 pl-4">
                  <p className="slug text-fg-400">CRITIC · OVERALL</p>
                  <p className="mt-1 font-display text-[20px] italic leading-7 text-fg-100">{view.round.critique.overall}</p>
                </blockquote>
              )}
              <ul className="flex flex-col gap-2">
                {view.round.agents.map((a) => (
                  <li key={a.agentId} className="data-sm text-fg-300">
                    <span className="text-fg-100">{a.agentId}</span>
                    {a.abstained ? <span className="text-no-400"> abstained: {a.abstained}</span> : ` · ${a.revisions.length} revision${a.revisions.length === 1 ? "" : "s"} after critique`}
                    {a.final?.summary && <span className="block body-sm text-fg-400">{a.final.summary}</span>}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              {view.round.disagreement && (
                <>
                  <p className="slug text-fg-400">DISAGREEMENT BY NODE</p>
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {Object.entries(view.round.disagreement).map(([k, v]) => (
                      <li key={k} className="flex items-center gap-2 data-sm">
                        <span className="w-24 truncate text-fg-300">{k}</span>
                        <span className="h-1.5 flex-1 rounded-[2px] bg-ink-750">
                          <span className="block h-full rounded-[2px] bg-bone-400" style={{ width: `${Math.min(100, v * 400)}%` }} />
                        </span>
                        <span className="w-12 text-right text-fg-100">{v.toFixed(3)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p className="mt-3 micro text-fg-400">
                Round {fmtDateTime(view.round.startedAt)} → {fmtTime(view.round.finishedAt)}. Withheld until the commit deadline so nobody can copy the desk.
              </p>
            </div>
          </div>
        </Panel>
      )}

      <VerifyDrawer view={view} open={verify.open} agentId={verify.agentId} onOpenChange={(o) => setVerify((v) => ({ ...v, open: o }))} />
      <ShortcutHelp open={help} onOpenChange={setHelp} />
    </div>
  );
}

function ShortcutHelp({ open, onOpenChange }: { open: boolean; onOpenChange(o: boolean): void }) {
  const rows: [string, string][] = [
    ["Space", "Play / pause the replay"],
    ["[  ]", "Step one HCS message back / forward"],
    ["L", "Jump to the live head"],
    ["← →", "Move between tiles (when a tile has focus)"],
    ["⌘K", "Jump to a chain, agent or page"],
  ];
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-ink-950/70" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[81] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius-md)] border border-line-600 bg-ink-850 p-5">
          <Dialog.Title className="font-display text-[24px] text-fg-100">Keyboard</Dialog.Title>
          <Dialog.Description className="sr-only">Replay and navigation shortcuts</Dialog.Description>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="data-sm text-amber-400">{k}</dt>
                <dd className="body-sm text-fg-300">{v}</dd>
              </div>
            ))}
          </dl>
          <Dialog.Close className="mt-4 slug text-fg-400 hover:text-fg-100">Close</Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ChainSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className="flex flex-col gap-3 border-b border-line-700 pb-5">
        <span className="skeleton h-3 w-96 max-w-full" />
        <span className="skeleton h-10 w-[36rem] max-w-full" />
      </div>
      <div className={cn("rounded-[var(--radius-md)] border border-line-700 bg-ink-850 p-6")}>
        <StageSkeleton count={4} />
        <span className="skeleton mt-8 block h-2 w-full" />
      </div>
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="rounded-[var(--radius-md)] border border-line-700 bg-ink-850 p-4 xl:col-span-5">
          <SkeletonRows rows={6} />
        </div>
        <div className="rounded-[var(--radius-md)] border border-line-700 bg-ink-850 p-4 xl:col-span-4">
          <SkeletonRows rows={6} />
        </div>
        <div className="rounded-[var(--radius-md)] border border-line-700 bg-ink-850 p-4 xl:col-span-3">
          <SkeletonRows rows={6} />
        </div>
      </div>
    </div>
  );
}
