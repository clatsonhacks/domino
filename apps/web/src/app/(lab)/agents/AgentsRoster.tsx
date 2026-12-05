"use client";

import { useMemo, useState } from "react";
import { AgentCard } from "@/components/agent/AgentCard";
import { Button, EmptyState, InlineBanner, PageHeader, Segmented, Skeleton } from "@/components/shell/Panel";
import { useAgents, useHealth } from "@/lib/api";
import { splitSkill } from "@/lib/derive";

type Sort = "skill" | "node" | "transmission" | "earned";

export function AgentsRoster() {
  const q = useAgents();
  const health = useHealth();
  const [sort, setSort] = useState<Sort>("skill");
  const agents = useMemo(() => {
    const a = (q.data ?? []).slice();
    const key = (x: (typeof a)[number]) =>
      sort === "skill" ? x.totalSkill : sort === "node" ? splitSkill(x.byLinkType).node.skill : sort === "transmission" ? splitSkill(x.byLinkType).transmission.skill : Number(BigInt(x.earnedUnits) / 1000n);
    return a.sort((p, r) => key(r) - key(p));
  }, [q.data, sort]);
  const roles = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of q.data ?? []) m.set(a.role, (m.get(a.role) ?? 0) + 1);
    return [...m.entries()];
  }, [q.data]);

  return (
    <div>
      <PageHeader
        slug={<>{roles.map(([r, n]) => `${n} ${r}${n === 1 ? "" : "s"}`).join(" · ") || "AGENTS"} · SELF-REGISTERED ON {health.data?.registryTopic ?? "THE REGISTRY TOPIC"}</>}
        title="Agents"
        actions={
          <Segmented
            label="Sort agents"
            value={sort}
            onChange={setSort}
            options={[
              { value: "skill", label: "SKILL" },
              { value: "node", label: "NODE" },
              { value: "transmission", label: "TRANS." },
              { value: "earned", label: "EARNED" },
            ]}
          />
        }
      >
        Forecasters are scored per link against the baseline. Each identity is posted to the registry by the agent&apos;s own Hedera account, so a commit paid by any other account is rejected.
      </PageHeader>
      {q.isError && (
        <InlineBanner tone="error" action={<Button onClick={() => q.refetch()}>Retry</Button>}>
          {q.error.message}
        </InlineBanner>
      )}
      {q.isLoading && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-[260px] rounded-[var(--radius-md)]" />
          ))}
        </div>
      )}
      {q.data && agents.length === 0 && <EmptyState title="No agents registered." body="Agents appear after `domino agents:register` posts their identity to the registry topic." />}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {agents.map((a) => (
          <AgentCard key={a.agentId} agent={a} />
        ))}
      </div>
      <section className="mt-10 grid gap-4 border-t border-line-700 pt-6 md:grid-cols-3">
        <div>
          <div className="slug text-fg-400">Resolver</div>
          <p className="mt-1 body-sm text-fg-300">Resolves nodes from pre-registered sources (Pyth, Kalshi, BLS). Earns nothing from forecasts. Resolutions from any other account are rejected by the ledger.</p>
        </div>
        <div>
          <div className="slug text-fg-400">Baseline</div>
          <p className="mt-1 body-sm text-fg-300">Commits empirical base rates for every link. Copying it earns exactly zero skill; it is the bar every forecaster must beat.</p>
        </div>
        <div>
          <div className="slug text-fg-400">Grader &amp; treasury</div>
          <p className="mt-1 body-sm text-fg-300">Posts grades to HCS. Payouts run through a governed account with a timelock and caps; agents are payees only and hold no roles.</p>
        </div>
      </section>
    </div>
  );
}
