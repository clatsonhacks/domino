"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChainCard } from "@/components/chain/ChainCard";
import { MiniChain } from "@/components/chain/MiniChain";
import { TxLink } from "@/components/proof/TxLink";
import { LiveDot } from "@/components/primitives/LiveDot";
import { StatusTag } from "@/components/primitives/StatusTag";
import { Button, EmptyState, InlineBanner, PageHeader, Segmented, SkeletonRows } from "@/components/shell/Panel";
import { useChains, useHealth } from "@/lib/api";
import { PHASE_LABEL, nextEvent, nodeState, phaseGroup, type PhaseGroup } from "@/lib/derive";
import { fmtCountdown, fmtDateTime, fmtProb } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import type { ChainListItem } from "@/lib/types";

type Sort = "recent" | "seq" | "title";

export function ChainsIndex() {
  const q = useChains();
  const health = useHealth();
  const now = useNow(1000);
  const [group, setGroup] = useState<PhaseGroup | "all">("all");
  const [sort, setSort] = useState<Sort>("recent");

  const chains = useMemo(() => q.data ?? [], [q.data]);
  const counts = useMemo(() => {
    const c = { live: 0, upcoming: 0, settled: 0 };
    for (const x of chains) c[phaseGroup(x, now || Date.now())]++;
    return c;
  }, [chains, now]);
  const rows = useMemo(() => {
    const n = now || Date.now();
    const f = chains.filter((c) => group === "all" || phaseGroup(c, n) === group);
    const by: Record<Sort, (a: ChainListItem, b: ChainListItem) => number> = {
      recent: (a, b) => Date.parse(b.commitDeadline) - Date.parse(a.commitDeadline),
      seq: (a, b) => b.lastSeq - a.lastSeq,
      title: (a, b) => a.chainId.localeCompare(b.chainId),
    };
    return f.slice().sort(by[sort]);
  }, [chains, group, sort, now]);
  const featured = useMemo(() => {
    const n = now || Date.now();
    return chains.filter((c) => phaseGroup(c, n) === "live").sort((a, b) => b.lastSeq - a.lastSeq)[0] ?? chains.filter((c) => phaseGroup(c, n) === "upcoming")[0];
  }, [chains, now]);

  return (
    <div>
      <PageHeader
        slug={<>REGISTRY {health.data?.registryTopic ? <TxLink chain="hedera" kind="topic" value={health.data.registryTopic} /> : "—"} · {chains.length} CHAINS</>}
        title="Chains"
        actions={
          <Segmented
            label="Filter by status"
            value={group}
            onChange={setGroup}
            options={[
              { value: "all", label: `ALL ${chains.length}` },
              { value: "live", label: `LIVE ${counts.live}` },
              { value: "upcoming", label: `UPCOMING ${counts.upcoming}` },
              { value: "settled", label: `SETTLED ${counts.settled}` },
            ]}
          />
        }
      >
        Every chain is pre-registered on its own HCS topic: data sources, thresholds and windows are fixed before any forecast is sealed.
      </PageHeader>

      {q.isError && (
        <div className="mb-6">
          <InlineBanner tone="error" action={<Button onClick={() => q.refetch()}>Retry</Button>}>
            {q.error.message}. Start it with <code className="data-sm">pnpm --filter @domino/services domino api</code> (or <code className="data-sm">sim</code>).
          </InlineBanner>
        </div>
      )}

      {featured && (
        <section aria-label="Featured chain" className="mb-8">
          <div className="mb-2 slug text-fg-400">FEATURED</div>
          <ChainCard chain={featured} now={now} size="lg" />
        </section>
      )}

      <section aria-label="All chains" className="rounded-[var(--radius-md)] border border-line-700 bg-ink-850">
        {q.isLoading ? (
          <div className="p-4">
            <SkeletonRows rows={8} />
          </div>
        ) : chains.length === 0 && !q.isError ? (
          <div className="px-4">
            <EmptyState title="No chains registered yet." body={<>Register one with <code className="data-sm">domino chain:register specs/chains/…</code>. It appears here as soon as its register message reaches consensus.</>} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <caption className="sr-only">Registered chains</caption>
              <thead>
                <tr className="h-9 border-b border-line-700 text-left slug text-fg-400">
                  <th scope="col" className="pl-4 font-medium">
                    <SortBtn active={sort === "title"} onClick={() => setSort("title")}>Chain</SortBtn>
                  </th>
                  <th scope="col" className="font-medium">Nodes</th>
                  <th scope="col" className="font-medium">Status</th>
                  <th scope="col" className="font-medium">Sealed</th>
                  <th scope="col" className="font-medium">
                    <SortBtn active={sort === "recent"} onClick={() => setSort("recent")}>Next event</SortBtn>
                  </th>
                  <th scope="col" className="text-right font-medium">Root P</th>
                  <th scope="col" className="text-right font-medium">Leaf P</th>
                  <th scope="col" className="pl-6 font-medium">Topic</th>
                  <th scope="col" className="pr-4 text-right font-medium">
                    <SortBtn active={sort === "seq"} onClick={() => setSort("seq")}>HCS</SortBtn>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const n = now || Date.now();
                  const g = phaseGroup(c, n);
                  const nx = nextEvent(c, n);
                  const root = c.nodes[0];
                  const leaf = c.nodes[c.nodes.length - 1];
                  return (
                    <tr key={c.chainId} className="group relative h-11 border-b border-line-700 last:border-0 hover:bg-ink-800">
                      <th scope="row" className="pl-4 text-left font-normal">
                        <Link href={`/chains/${c.chainId}`} className="block after:absolute after:inset-0 focus-visible:outline-none">
                          <span className="block data text-fg-100">{c.chainId}</span>
                          <span className="block max-w-[38ch] truncate micro text-fg-400">{c.title}</span>
                        </Link>
                      </th>
                      <td>
                        <MiniChain nodes={c.nodes.map((x) => ({ id: x.id, state: nodeState(x, n) }))} />
                      </td>
                      <td>
                        {g === "live" ? (
                          <StatusTag tone="amber" icon={<LiveDot tone="live" />}>LIVE</StatusTag>
                        ) : g === "upcoming" ? (
                          <StatusTag tone="neutral">UPCOMING</StatusTag>
                        ) : (
                          <StatusTag tone={c.phase === "graded" ? "yes" : "neutral"} filled={c.phase === "graded"}>{PHASE_LABEL[c.phase]}</StatusTag>
                        )}
                      </td>
                      <td className="data-sm text-fg-300">
                        {c.agents} <span className="text-fg-500">/</span> {c.revealed} rev.
                      </td>
                      <td className="data-sm text-fg-300">
                        {nx ? (
                          <>
                            {nx.label} <span className="text-fg-100 tnum">{fmtCountdown(nx.atMs - n)}</span>
                          </>
                        ) : (
                          <span className="text-fg-400">{fmtDateTime(c.nodes[c.nodes.length - 1]?.window.end ?? c.commitDeadline)}</span>
                        )}
                      </td>
                      <td className="text-right data-sm text-fg-100">{root && c.probabilities ? fmtProb(c.probabilities[root.id]) : "—"}</td>
                      <td className="text-right data-sm text-fg-100">{leaf && c.probabilities ? fmtProb(c.probabilities[leaf.id]) : "—"}</td>
                      <td className="relative z-10 pl-6">
                        <TxLink chain="hedera" kind="topic" value={c.topicId} />
                      </td>
                      <td className="pr-4 text-right data-sm text-fg-400">#{c.lastSeq}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function SortBtn({ active, onClick, children }: { active: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={active ? "text-fg-100 underline decoration-amber-400 underline-offset-4" : "hover:text-fg-100"}>
      {children}
    </button>
  );
}
