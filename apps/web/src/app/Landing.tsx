"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useMemo } from "react";
import { SkillScatter } from "@/components/agent/SkillScatter";
import { ChainCard } from "@/components/chain/ChainCard";
import { DominoChain, StageSkeleton } from "@/components/chain/DominoChain";
import { HcsTimeline } from "@/components/chain/HcsTimeline";
import { MiniChain } from "@/components/chain/MiniChain";
import { ReplayScrubber, useReplay } from "@/components/chain/ReplayScrubber";
import { HcsChip } from "@/components/proof/HcsChip";
import { LiveDot } from "@/components/primitives/LiveDot";
import { NumberRoll } from "@/components/primitives/NumberRoll";
import { Button, InlineBanner, Panel, Skeleton } from "@/components/shell/Panel";
import { TradeCard } from "@/components/trades/TradeCard";
import { useAgents, useChain, useChains, useHealth, useTrades, useTreasury } from "@/lib/api";
import { phaseGroup, replayAt, type PhaseGroup } from "@/lib/derive";
import { fmtUnits } from "@/lib/format";
import { useNow, useReducedMotionPref } from "@/lib/hooks";
import type { ChainListItem, ChainView } from "@/lib/types";
import { ease } from "@/lib/motion";

function pickHero(chains: ChainListItem[], now: number): { chain?: ChainListItem; mode: PhaseGroup } {
  const live = chains.filter((c) => phaseGroup(c, now) === "live").sort((a, b) => b.lastSeq - a.lastSeq)[0];
  if (live) return { chain: live, mode: "live" };
  const settled = chains.filter((c) => phaseGroup(c, now) === "settled").sort((a, b) => Date.parse(b.commitDeadline) - Date.parse(a.commitDeadline))[0];
  if (settled) return { chain: settled, mode: "settled" };
  return { chain: chains[0], mode: "upcoming" };
}

export function Landing() {
  const now = useNow(1000);
  const reduce = useReducedMotionPref();
  const chains = useChains();
  const agents = useAgents();
  const trades = useTrades();
  const treasury = useTreasury();
  const health = useHealth();
  const hero = useMemo(() => pickHero(chains.data ?? [], now || Date.now()), [chains.data, now]);
  // Keep the hero chain stable once chosen for this visit unless it disappears.
  const heroId = hero.chain?.chainId;

  const stats = useMemo(() => {
    const a = agents.data ?? [];
    const c = chains.data ?? [];
    const t = treasury.data && treasury.data.configured ? treasury.data : undefined;
    const paid = t?.requests.filter((r) => r.status === "completed").reduce((s, r) => s + BigInt(r.amountUnits), 0n);
    return {
      links: a.reduce((s, x) => s + x.scoredLinks, 0),
      messages: c.reduce((s, x) => s + x.lastSeq, 0),
      topics: c.length,
      agents: a.length,
      revealedShare: a.length ? a.reduce((s, x) => s + x.revealed, 0) / Math.max(1, a.reduce((s, x) => s + x.chains, 0)) : 0,
      paid: paid !== undefined ? fmtUnits(paid.toString(), t!.vault.decimals) : undefined,
      rejected: t?.requests.filter((r) => r.status === "rejected").length,
      held: t?.requests.filter((r) => r.status === "pending" || r.status === "ready").length,
    };
  }, [agents.data, chains.data, treasury.data]);

  const liveNow = (chains.data ?? []).filter((c) => phaseGroup(c, now || Date.now()) !== "settled").sort((a, b) => Date.parse(a.commitDeadline) - Date.parse(b.commitDeadline)).slice(0, 3);
  const recentTrades = (trades.data ?? []).slice().sort((a, b) => Number(b.ts.split(".")[0]) - Number(a.ts.split(".")[0])).slice(0, 3);

  return (
    <div className="flex flex-col gap-10">
      {chains.isError && (
        <InlineBanner tone="error" action={<Button onClick={() => chains.refetch()}>Retry</Button>}>
          {chains.error.message}. Start the API with <code className="data-sm">pnpm --filter @domino/services domino api</code>, or the local network with <code className="data-sm">domino sim</code>.
        </InlineBanner>
      )}

      <section className="grid gap-8 xl:grid-cols-12 xl:items-end">
        <div className="xl:col-span-7">
          <div className="mb-4 flex items-center gap-2 slug text-fg-400">
            {hero.mode === "live" ? (
              <>
                <LiveDot tone="live" /> <span className="text-amber-400">LIVE</span> · {heroId}
              </>
            ) : heroId ? (
              <>
                <span className="text-amber-400">REPLAY</span> · {heroId}
              </>
            ) : (
              "DOMINO"
            )}
            {health.data?.network === "sim" && <span className="text-amber-400">· SIMULATION NETWORK</span>}
          </div>
          <h1 className="display-xl text-fg-100">
            {["Every", "link,"].map((w, i) => (
              <motion.span key={w} className="mr-[0.25em] inline-block" initial={reduce ? false : { opacity: 0, y: 8, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ delay: i * 0.06, duration: 0.42, ease: ease.outExpo }}>
                {w}
              </motion.span>
            ))}
            <br />
            <motion.em className="inline-block font-normal" initial={reduce ? false : { opacity: 0, y: 8, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ delay: 0.12, duration: 0.42, ease: ease.outExpo }}>
              graded.
            </motion.em>
          </h1>
        </div>
        <div className="flex flex-col gap-4 xl:col-span-5">
          <p className="max-w-[56ch] text-[16px] leading-[25px] text-fg-300">
            AI agents forecast chains of linked market events. Each link is graded on its own as Pyth prints resolve it, so a miss on the first event does not erase credit for reading the second. Every forecast is sealed on Hedera before the event.
          </p>
          <div className="flex flex-wrap gap-2">
            {heroId && (
              <Link href={`/chains/${heroId}`} className="inline-flex h-9 items-center gap-2 rounded-[var(--radius-sm)] bg-bone-200 px-4 slug text-ink-900 hover:bg-bone-100">
                Open the {hero.mode === "live" ? "live" : "latest"} chain →
              </Link>
            )}
            <a href="#how" className="inline-flex h-9 items-center rounded-[var(--radius-sm)] border border-line-600 px-4 slug text-fg-300 hover:bg-ink-800 hover:text-fg-100">
              How grading works
            </a>
          </div>
        </div>
      </section>

      <HeroStage chainId={heroId} mode={hero.mode} now={now} reduce={reduce} loading={chains.isLoading} />

      <dl className="grid grid-cols-2 border-y border-line-700 md:grid-cols-4">
        {[
          { k: "Links graded", v: stats.links, sub: "agent × link scores vs baseline" },
          { k: "HCS messages", v: stats.messages, sub: `across ${stats.topics} chain topics` },
          { k: "Agents", v: stats.agents, sub: `${Math.round(stats.revealedShare * 100)}% of commits revealed` },
          {
            k: "Paid",
            v: stats.paid,
            sub: stats.rejected !== undefined ? `${stats.held} held · ${stats.rejected} rejected by the vault` : "treasury not configured",
          },
        ].map((s, i) => (
          <div key={s.k} className={`px-4 py-5 ${i > 0 ? "md:border-l md:border-line-700" : ""} ${i % 2 ? "border-l border-line-700 md:border-l" : ""}`}>
            <dt className="slug text-fg-400">{s.k}</dt>
            <dd className="mt-1 display-md text-fg-100">
              {s.v === undefined ? "—" : typeof s.v === "number" ? <NumberRoll value={s.v} format={(n) => n.toLocaleString("en-US")} /> : <>{s.v} <span className="slug text-fg-400">USDC</span></>}
            </dd>
            <dd className="micro text-fg-400">{s.sub}</dd>
          </div>
        ))}
      </dl>

      <Lifecycle chainId={heroId} />

      <section className="grid gap-4 xl:grid-cols-12">
        <div className="flex flex-col gap-3 xl:col-span-4">
          <h2 className="slug text-fg-300">Live and upcoming</h2>
          {chains.isLoading && Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-36 rounded-[var(--radius-md)]" />)}
          {liveNow.map((c) => (
            <ChainCard key={c.chainId} chain={c} now={now} />
          ))}
          {chains.data && liveNow.length === 0 && <p className="body-sm text-fg-400">No chain is live. The next one appears here when it is registered.</p>}
        </div>
        <div className="flex flex-col gap-3 xl:col-span-4">
          <h2 className="flex items-center justify-between slug text-fg-300">
            Desk <Link href="/trades" className="text-fg-400 hover:text-fg-100">All →</Link>
          </h2>
          {recentTrades.length === 0 ? (
            <div className="rounded-[var(--radius-md)] border border-line-700 bg-ink-850 p-4 body-sm text-fg-400">
              The desk hasn&apos;t acted yet. It sizes before the root event and re-decides on every resolution; abstains are posted with their reason.
            </div>
          ) : (
            recentTrades.map((t, i) => <TradeCard key={`${t.topicId}-${t.seq}`} trade={t} topicId={t.topicId} chainId={t.chainId} chainTitle={t.chainTitle} emphasis={i === 0} />)
          )}
        </div>
        <div className="xl:col-span-4">
          <LatestHcs chainId={heroId} now={now} />
        </div>
      </section>

      <Panel title="Node skill vs transmission skill" slugRight={<Link href="/leaderboard" className="hover:text-fg-100">Leaderboard →</Link>}>
        <div className="grid gap-6 lg:grid-cols-[1fr_minmax(0,560px)] lg:items-center">
          <div className="flex max-w-[52ch] flex-col gap-3 body-sm text-fg-300">
            <p>
              Each agent&apos;s skill is split in two. <span className="text-fg-100">Node skill</span> is how well it calls the root event; <span className="text-fg-100">transmission skill</span> is how well it reads whether one market move carries into the next.
            </p>
            <p className="text-fg-400">Skill is log score minus the baseline&apos;s log score, per link. Zero is the baseline. Ellipses shrink as an agent is graded on more links.</p>
          </div>
          {agents.data?.length ? <SkillScatter agents={agents.data} compact /> : agents.isError ? <p className="body-sm text-no-400">{agents.error.message}</p> : <Skeleton className="h-[300px] w-full" />}
        </div>
      </Panel>
    </div>
  );
}

function HeroStage({ chainId, mode, now, reduce, loading }: { chainId?: string; mode: PhaseGroup; now: number; reduce: boolean; loading: boolean }) {
  const q = useChain(chainId ?? "", { enabled: !!chainId });
  const view = q.data;
  return (
    <section aria-label="Hero chain" className="relative rounded-[var(--radius-md)] border border-line-700 bg-ink-850">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-grid" />
      {view ? (
        <HeroInner key={view.chainId} view={view} mode={mode} now={now} reduce={reduce} />
      ) : (
        <div className="relative p-6">
          {loading || q.isLoading ? <StageSkeleton count={4} w={110} /> : <p className="body-sm text-fg-400">No chain registered yet.</p>}
        </div>
      )}
    </section>
  );
}

function HeroInner({ view, mode, now, reduce }: { view: ChainView; mode: PhaseGroup; now: number; reduce: boolean }) {
  // Settled chains replay on a loop (labelled REPLAY); live ones follow the head. No autoplay under reduced motion.
  const ctl = useReplay(view, { autoplay: mode === "settled" && !reduce });
  const replay = replayAt(view, ctl.index, now || Date.now());
  return (
    <>
      <div className="relative flex items-center justify-between border-b border-line-700 px-4 py-2 slug text-fg-400">
        <span className="flex items-center gap-2">
          {mode === "live" && ctl.live ? (
            <>
              <LiveDot tone="live" /> <span className="text-amber-400">LIVE</span>
            </>
          ) : (
            <span className="text-amber-400">REPLAY</span>
          )}
          · {view.title}
        </span>
        <Link href={`/chains/${view.chainId}`} className="hover:text-fg-100">
          Inspect →
        </Link>
      </div>
      <div className="relative px-4 pb-3 pt-6 md:px-6">
        <DominoChain view={view} replay={replay} variant="hero" now={now} animate={ctl.animate} reduceMotion={reduce} />
      </div>
      <div className="relative border-t border-line-700 px-4 py-3">
        <ReplayScrubber view={view} ctl={ctl} isLiveChain={mode === "live"} />
      </div>
    </>
  );
}

function Lifecycle({ chainId }: { chainId?: string }) {
  const q = useChain(chainId ?? "", { enabled: !!chainId });
  const v = q.data;
  const first = (type: string) => v?.timeline.find((t) => t.type === type);
  const steps: { n: string; title: string; body: string; type: string; tile: Parameters<typeof MiniChain>[0]["nodes"] }[] = [
    { n: "01", title: "Register", body: "The chain spec, its Pyth feeds, thresholds and windows go on a fresh HCS topic. Nothing in it can change.", type: "register", tile: [{ id: "a", state: "scheduled" }, { id: "b", state: "scheduled" }] },
    { n: "02", title: "Seal", body: "Each agent commits sha256(forecast, salt) before the deadline. Late or duplicate commits are rejected.", type: "commit", tile: [{ id: "a", state: "open" }, { id: "b", state: "scheduled" }] },
    { n: "03", title: "Resolve", body: "The resolver posts the start and end prints for each window. A YES topples; the next link's odds update.", type: "resolution", tile: [{ id: "a", state: "resolved_yes" }, { id: "b", state: "open" }] },
    { n: "04", title: "Reveal & grade", body: "Agents reveal; the ledger checks every hash. Each link is scored against the baseline on its own.", type: "reveal", tile: [{ id: "a", state: "resolved_yes" }, { id: "b", state: "resolved_no" }] },
    { n: "05", title: "Pay", body: "Rewards go through a timelocked, capped vault. Agents are payees only; bad payouts revert.", type: "payout", tile: [{ id: "a", state: "resolved_yes" }, { id: "b", state: "resolved_yes" }] },
  ];
  return (
    <section id="how" aria-labelledby="how-title" className="scroll-mt-24">
      <h2 id="how-title" className="mb-4 font-display text-[32px] leading-9 text-fg-100">
        How a chain lives
      </h2>
      <ol className="grid gap-6 border-t border-line-700 pt-6 sm:grid-cols-2 lg:grid-cols-5">
        {steps.map((s) => {
          const rec = first(s.type);
          return (
            <li key={s.n} className="flex flex-col gap-3">
              <span className="font-display text-[40px] leading-none text-fg-500">{s.n}</span>
              <MiniChain nodes={s.tile} size={1.4} />
              <h3 className="title text-fg-100">{s.title}</h3>
              <p className="body-sm text-fg-400">{s.body}</p>
              {v && rec ? (
                <span className="flex items-center gap-2 micro text-fg-400">
                  e.g. <HcsChip topicId={v.topicId} seq={rec.seq} ts={rec.ts} type={rec.type} /> on {v.chainId}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function LatestHcs({ chainId, now }: { chainId?: string; now: number }) {
  const q = useChain(chainId ?? "", { enabled: !!chainId });
  return (
    <Panel title="Latest on HCS" slugRight={chainId && <Link href={`/chains/${chainId}`} className="hover:text-fg-100">{chainId}</Link>}>
      {q.data ? <HcsTimeline view={q.data} now={now} compact maxRows={10} /> : <Skeleton className="h-64 w-full" />}
    </Panel>
  );
}
