"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { HcsChip } from "@/components/proof/HcsChip";
import { TxLink } from "@/components/proof/TxLink";
import { CountdownRing } from "@/components/primitives/CountdownRing";
import { NumberRoll } from "@/components/primitives/NumberRoll";
import { StatusTag, type Tone } from "@/components/primitives/StatusTag";
import { Button, EmptyState, InlineBanner, PageHeader, Panel, Segmented, Skeleton, SkeletonRows } from "@/components/shell/Panel";
import { useTreasury } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtCountdown, fmtDateTime, fmtDuration, fmtHash, fmtTime, fmtUnits, unitsToNumber } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import type { TreasuryRequest, TreasuryStatus } from "@/lib/types";

const STATUS: Record<TreasuryRequest["status"], { label: string; tone: Tone; filled: boolean }> = {
  pending: { label: "HELD · TIMELOCK", tone: "amber", filled: false },
  ready: { label: "RELEASABLE", tone: "yes", filled: false },
  completed: { label: "PAID", tone: "yes", filled: true },
  cancelled: { label: "CANCELLED", tone: "neutral", filled: false },
  rejected: { label: "REJECTED", tone: "no", filled: true },
};

/** Render a PayoutVault custom error with its arguments where we can reconstruct them. */
export function describeReject(r: TreasuryRequest, t: TreasuryStatus): string {
  const d = t.vault.decimals;
  switch (r.reason) {
    case "OverPayoutCap":
      return `OverPayoutCap(amount ${fmtUnits(r.amountUnits, d)}, cap ${fmtUnits(t.vault.perPayoutCapUnits, d)})`;
    case "OverEpochCap":
      return `OverEpochCap(wouldBe > cap ${fmtUnits(t.vault.epochCapUnits, d)})`;
    case "NotPayee":
      return `NotPayee(${fmtHash(r.payee, 4, 4)})`;
    case "AlreadyPaid":
      return `AlreadyPaid(grade ${r.hcsTopicId}#${r.gradeSeq})`;
    case undefined:
      return "reverted (reason not decoded)";
    default:
      return r.reason.includes("(") ? r.reason : `${r.reason}()`;
  }
}

export function TreasuryScreen() {
  const q = useTreasury();
  const now = useNow(1000);
  const [filter, setFilter] = useState<"all" | "completed" | "held" | "rejected" | "cancelled">("all");

  if (q.isError) {
    return (
      <div>
        <PageHeader title="Treasury" />
        <InlineBanner tone="error" action={<Button onClick={() => q.refetch()}>Retry</Button>}>
          {q.error.message}
        </InlineBanner>
      </div>
    );
  }
  if (!q.data) return <TreasurySkeleton />;
  if (!q.data.configured) return <NotConfigured />;
  const t = q.data;
  return <Configured t={t} now={now} filter={filter} setFilter={setFilter} />;
}

function Configured({ t, now, filter, setFilter }: { t: TreasuryStatus; now: number; filter: "all" | "completed" | "held" | "rejected" | "cancelled"; setFilter(f: "all" | "completed" | "held" | "rejected" | "cancelled"): void }) {
  const d = t.vault.decimals;
  const sym = t.vault.tokenSymbol;
  const ex = t.explorerBaseUrl;
  const spent = unitsToNumber(t.vault.epochSpentUnits, d);
  const cap = unitsToNumber(t.vault.epochCapUnits, d);
  const frac = cap ? spent / cap : 0;
  const pending = t.requests.filter((r) => r.status === "pending" || r.status === "ready").sort((a, b) => Date.parse(a.releaseAt ?? a.requestedAt) - Date.parse(b.releaseAt ?? b.requestedAt));
  const log = t.requests
    .filter((r) => filter === "all" || (filter === "held" ? r.status === "pending" || r.status === "ready" : r.status === filter))
    .slice()
    .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));
  const counts = {
    completed: t.requests.filter((r) => r.status === "completed").length,
    rejected: t.requests.filter((r) => r.status === "rejected").length,
    held: pending.length,
    cancelled: t.requests.filter((r) => r.status === "cancelled").length,
  };
  const payeeAgent = new Map(t.vault.payees.map((p) => [p.address.toLowerCase(), p.agentId]));
  const net = t.network === "sim" ? "SIMULATION" : "BASE SEPOLIA";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        slug={
          <>
            <span>Bloxchain governed account on</span>
            <span className={t.simulated ? "text-amber-400" : "text-base"}>{net}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              account <TxLink chain="base" kind="address" value={t.account.address} baseUrl={ex} />
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              vault <TxLink chain="base" kind="address" value={t.vault.address} baseUrl={ex} />
            </span>
          </>
        }
        title="Treasury"
        actions={t.simulated ? <StatusTag tone="amber" filled>SIMULATION</StatusTag> : <StatusTag tone="base">BASE SEPOLIA</StatusTag>}
      >
        Rewards from HCS grades are paid through a governed account: every payout is requested, held by a {fmtDuration(t.account.timelockSec)} timelock, approved by a separate role, and checked by the vault&apos;s caps. Agents are payees only.
      </PageHeader>

      {t.simulated && (
        <InlineBanner tone="sim">
          <span className="slug text-amber-400">SIMULATION</span> · Served by the local simulation network. No real funds; transaction hashes are synthetic and BaseScan links will not resolve.
        </InlineBanner>
      )}

      <dl className="grid grid-cols-1 overflow-hidden rounded-[var(--radius-md)] border border-line-700 bg-ink-850 sm:grid-cols-2 xl:grid-cols-4">
        <div className="border-b border-line-700 p-4 sm:border-r xl:border-b-0">
          <dt className="slug text-fg-400">Vault balance</dt>
          <dd className="mt-1 display-md text-fg-100">
            <NumberRoll value={unitsToNumber(t.vault.balanceUnits, d)} format={(v) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} /> <span className="slug text-fg-400">{sym}</span>
          </dd>
          <dd className="micro text-fg-400">
            token <TxLink chain="base" kind="address" value={t.vault.token} baseUrl={ex} />
          </dd>
        </div>
        <div className="border-b border-line-700 p-4 xl:border-b-0 xl:border-r">
          <dt className="slug text-fg-400">Per-payout cap</dt>
          <dd className="mt-1 display-md text-fg-100">
            {fmtUnits(t.vault.perPayoutCapUnits, d)} <span className="slug text-fg-400">{sym}</span>
          </dd>
          <dd className="micro text-fg-400">larger requests revert OverPayoutCap</dd>
        </div>
        <div className="border-b border-line-700 p-4 sm:border-r sm:border-b-0">
          <dt className="slug text-fg-400">Epoch cap</dt>
          <dd className="mt-1 data text-fg-100">
            {fmtUnits(t.vault.epochSpentUnits, d)} / {fmtUnits(t.vault.epochCapUnits, d)} <span className="slug text-fg-400">{sym}</span>
          </dd>
          <dd className="mt-2 flex gap-[3px]" role="meter" aria-valuemin={0} aria-valuemax={cap} aria-valuenow={spent} aria-label="Epoch spend">
            {Array.from({ length: 10 }, (_, i) => (
              <span
                key={i}
                className={cn("h-1.5 flex-1 rounded-[1px]", i < Math.round(frac * 10) ? (frac >= 1 ? "bg-no-400" : frac > 0.8 ? "bg-amber-400" : "bg-bone-200") : "bg-ink-750")}
              />
            ))}
          </dd>
          <dd className="mt-1.5 micro text-fg-400">resets in {now ? fmtCountdown(Date.parse(t.vault.epochEndsAt) - now) : "—"}</dd>
        </div>
        <div className="p-4">
          <dt className="slug text-fg-400">Path</dt>
          <dd className="mt-1 data text-fg-100">DELAYED ONLY · lock {fmtDuration(t.account.timelockSec)}</dd>
          <dd className="micro text-fg-400">request → timelock → approve → vault.payout</dd>
        </div>
      </dl>

      <Panel title={`Pending · timelock queue (${pending.length})`} slugRight={<span>Approvals are signed by the approver wallet, not this dashboard.</span>}>
        {pending.length === 0 ? (
          <p className="body-sm text-fg-400">No payouts waiting. Every payout uses the delayed path.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line-700">
            {pending.map((r) => {
              const until = Date.parse(r.releaseAt ?? r.requestedAt);
              const ready = r.status === "ready" || (now !== 0 && now >= until);
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-4 py-3">
                  <CountdownRing from={Date.parse(r.requestedAt)} until={until} now={now} label="HELD" doneLabel="RELEASABLE" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="data text-fg-100">
                        {fmtUnits(r.amountUnits, d)} {sym}
                      </span>
                      <span className="text-fg-500">→</span>
                      {r.agentId && (
                        <Link href={`/agents/${r.agentId}`} className="inline-flex items-center gap-1.5 data-sm text-fg-100 hover:underline">
                          <AgentAvatar agentId={r.agentId} size={20} /> {r.agentId}
                        </Link>
                      )}
                      <TxLink chain="base" kind="address" value={r.payee} baseUrl={ex} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 data-sm text-fg-400">
                      for grade <HcsChip topicId={r.hcsTopicId} seq={r.gradeSeq} type="grade" /> · requested {fmtTime(r.requestedAt, true)} · releases {fmtTime(until, true)}
                      {r.requestTxHash && <TxLink chain="base" kind="tx" value={r.requestTxHash} baseUrl={ex} label="request tx" />}
                    </div>
                  </div>
                  <StatusTag tone={ready ? "yes" : "amber"}>{ready ? "AWAITING APPROVER" : `${fmtCountdown(until - now)} LEFT`}</StatusTag>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
        <Panel
          title="Governance log"
          bodyClassName="p-0"
          slugRight={
            <Segmented
              label="Filter log"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: `ALL ${t.requests.length}` },
                { value: "completed", label: `PAID ${counts.completed}` },
                { value: "held", label: `HELD ${counts.held}` },
                { value: "rejected", label: `REJECTED ${counts.rejected}` },
                { value: "cancelled", label: `CANCELLED ${counts.cancelled}` },
              ]}
            />
          }
        >
          {log.length === 0 ? (
            <p className="p-4 body-sm text-fg-400">No requests{filter !== "all" ? " with this status" : ""} yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead>
                  <tr className="h-9 border-b border-line-700 text-left slug text-fg-400">
                    <th scope="col" className="pl-4 font-medium">Time</th>
                    <th scope="col" className="font-medium">Status</th>
                    <th scope="col" className="text-right font-medium">Amount</th>
                    <th scope="col" className="pl-4 font-medium">Payee</th>
                    <th scope="col" className="font-medium">Grade</th>
                    <th scope="col" className="font-medium">Outcome</th>
                    <th scope="col" className="pr-4 font-medium">Txs</th>
                  </tr>
                </thead>
                <tbody>
                  {log.map((r) => {
                    const s = STATUS[r.status];
                    return (
                      <tr key={r.id} className={cn("h-11 border-b border-line-700 last:border-0", r.status === "rejected" && "shadow-[inset_2px_0_0_var(--color-no-400)]")}>
                        <td className="pl-4 data-sm text-fg-300">
                          <span title={fmtDateTime(r.requestedAt)}>{fmtTime(r.requestedAt, true)}</span>
                        </td>
                        <td>
                          <StatusTag tone={s.tone} filled={s.filled}>
                            {s.label}
                          </StatusTag>
                        </td>
                        <td className="text-right data text-fg-100">{fmtUnits(r.amountUnits, d)}</td>
                        <td className="pl-4">
                          <span className="inline-flex items-center gap-1.5 data-sm text-fg-100">
                            {r.agentId && <AgentAvatar agentId={r.agentId} size={20} />}
                            {r.agentId ?? payeeAgent.get(r.payee.toLowerCase()) ?? fmtHash(r.payee)}
                          </span>
                        </td>
                        <td>
                          <HcsChip topicId={r.hcsTopicId} seq={r.gradeSeq} type="grade" />
                        </td>
                        <td className="data-sm">
                          {r.status === "rejected" ? (
                            <code className="text-no-400">{describeReject(r, t)}</code>
                          ) : r.status === "completed" ? (
                            <span className="text-yes-400">vault.payout ok</span>
                          ) : r.status === "cancelled" ? (
                            <span className="text-fg-400">cancelled by governance</span>
                          ) : (
                            <span className="text-amber-400">held until {fmtTime(r.releaseAt ?? r.requestedAt, true)}</span>
                          )}
                        </td>
                        <td className="pr-4">
                          <span className="inline-flex items-center gap-3">
                            {r.requestTxHash && <TxLink chain="base" kind="tx" value={r.requestTxHash} baseUrl={ex} label="request" />}
                            {r.executeTxHash && <TxLink chain="base" kind="tx" value={r.executeTxHash} baseUrl={ex} label="execute" status={r.status === "rejected" ? "reverted" : "ok"} />}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel title="Roles">
            <RoleMap t={t} />
            <ul className="mt-4 flex flex-col divide-y divide-line-700">
              {t.account.roles.map((r) => (
                <li key={`${r.role}-${r.holder}`} className="flex items-center justify-between gap-3 py-2">
                  <span className="slug text-fg-300">{r.role}</span>
                  <TxLink chain="base" kind="address" value={r.holder} baseUrl={ex} />
                </li>
              ))}
              <li className="flex items-center justify-between gap-3 py-2">
                <span className="slug text-fg-300">AGENTS</span>
                <span className="data-sm text-fg-400">payees only · no roles</span>
              </li>
            </ul>
          </Panel>
          <Panel title="Guard allowlist">
            <ul className="flex flex-col gap-2">
              {t.account.allowlist.map((a) => (
                <li key={a.selector} className="data-sm">
                  <span className="text-fg-100">{a.target}</span>.<span className="text-fg-100">{a.signature}</span>
                  <span className="ml-2 text-fg-400">{a.selector}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 micro text-fg-400">The account can call nothing else on the vault.</p>
          </Panel>
          <Panel title={`Payees (${t.vault.payees.length})`}>
            <ul className="flex flex-col gap-2">
              {t.vault.payees.map((p) => (
                <li key={p.address} className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 data-sm text-fg-100">
                    {p.agentId && <AgentAvatar agentId={p.agentId} size={20} />}
                    {p.agentId ?? "—"}
                  </span>
                  <TxLink chain="base" kind="address" value={p.address} baseUrl={ex} />
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <PolicyTable t={t} />
    </div>
  );
}

function RoleMap({ t }: { t: TreasuryStatus }) {
  const box = (x: number, y: number, w: number, label: string, sub: string, dashed = false) => (
    <g>
      <rect x={x} y={y} width={w} height={38} rx={3} fill="var(--color-ink-900)" stroke="var(--color-line-600)" strokeDasharray={dashed ? "3 3" : undefined} />
      <text x={x + 8} y={y + 15} fill="var(--color-fg-100)" style={{ font: "600 10px var(--font-mono)", letterSpacing: "0.08em" }}>
        {label}
      </text>
      <text x={x + 8} y={y + 29} fill="var(--color-fg-400)" style={{ font: "10px var(--font-mono)" }}>
        {sub}
      </text>
    </g>
  );
  return (
    <svg viewBox="0 0 360 180" width="100%" role="img" aria-label="Payout flow: settler requests, timelock holds, approver approves, broadcaster relays, vault pays. Agents are payees only.">
      <defs>
        <marker id="rm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0 L8 4 L0 8 Z" fill="var(--color-fg-400)" />
        </marker>
      </defs>
      {box(4, 6, 104, "SETTLER", "request()")}
      {box(128, 6, 104, "TIMELOCK", fmtDuration(t.account.timelockSec))}
      {box(252, 6, 104, "APPROVER", "approve()")}
      {box(252, 76, 104, "BROADCASTER", "relays, pays gas")}
      {box(128, 76, 104, "PAYOUTVAULT", "caps · payees")}
      {box(4, 136, 104, "AGENTS", "payees only", true)}
      <path d="M108 25 H126" stroke="var(--color-fg-400)" markerEnd="url(#rm-arrow)" />
      <path d="M232 25 H250" stroke="var(--color-amber-400)" markerEnd="url(#rm-arrow)" />
      <path d="M304 44 V74" stroke="var(--color-fg-400)" markerEnd="url(#rm-arrow)" />
      <path d="M252 95 H234" stroke="var(--color-fg-400)" markerEnd="url(#rm-arrow)" />
      <path d="M180 114 V150 H110" stroke="var(--color-yes-400)" strokeDasharray="3 3" markerEnd="url(#rm-arrow)" />
      <text x={186} y={140} fill="var(--color-yes-400)" style={{ font: "10px var(--font-mono)" }}>
        payout(payee, amount, grade)
      </text>
    </svg>
  );
}

function PolicyTable({ t }: { t: TreasuryStatus }) {
  const latest = (pred: (r: TreasuryRequest) => boolean) =>
    t.requests
      .filter(pred)
      .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt))[0];
  const rows: { action: string; expected: string; tone: Tone; ex?: TreasuryRequest; exTx?: string }[] = [
    { action: "Payout within caps to a registered payee, after the timelock", expected: "PAID", tone: "yes", ex: latest((r) => r.status === "completed") },
    { action: "Payout above the per-payout cap", expected: "REVERTS · OverPayoutCap", tone: "no", ex: latest((r) => r.reason === "OverPayoutCap") },
    { action: "Payout that would exceed the epoch cap", expected: "REVERTS · OverEpochCap", tone: "no", ex: latest((r) => r.reason === "OverEpochCap") },
    { action: "Payout to an address that is not a payee", expected: "REVERTS · NotPayee", tone: "no", ex: latest((r) => r.reason === "NotPayee") },
    { action: "Same grade paid twice", expected: "REVERTS · AlreadyPaid", tone: "no", ex: latest((r) => r.reason === "AlreadyPaid") },
    { action: "Approve before the timelock releases", expected: "REVERTS (Bloxchain)", tone: "no" },
    { action: "Any payout request", expected: `HELD ${fmtDuration(t.account.timelockSec)}`, tone: "amber", ex: latest((r) => r.status === "pending" || r.status === "ready") },
  ];
  return (
    <Panel title="Policy · what the account and vault allow" bodyClassName="p-0">
      <table className="w-full">
        <thead>
          <tr className="h-9 border-b border-line-700 text-left slug text-fg-400">
            <th scope="col" className="pl-4 font-medium">Action</th>
            <th scope="col" className="font-medium">Result</th>
            <th scope="col" className="pr-4 font-medium">Latest example</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const tx = r.ex?.executeTxHash ?? r.ex?.requestTxHash;
            return (
              <tr key={r.action} className="h-10 border-b border-line-700 last:border-0">
                <th scope="row" className="pl-4 text-left body-sm font-normal text-fg-100">{r.action}</th>
                <td>
                  <StatusTag tone={r.tone}>{r.expected}</StatusTag>
                </td>
                <td className="pr-4">
                  {tx ? <TxLink chain="base" kind="tx" value={tx} baseUrl={t.explorerBaseUrl} label="see it happen" status={r.ex?.status === "rejected" ? "reverted" : "ok"} /> : <span className="data-sm text-fg-500">none recorded yet</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

function NotConfigured() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader slug="BLOXCHAIN GOVERNED ACCOUNT · BASE SEPOLIA" title="Treasury" actions={<StatusTag tone="neutral">NOT CONFIGURED</StatusTag>} />
      <div className="rounded-[var(--radius-md)] border border-line-700 bg-ink-850 px-5">
        <EmptyState
          title="The treasury is not connected to this API."
          body={
            <>
              The API answered <code className="data-sm">{"{ configured: false }"}</code>. Grades still post their rewards to HCS; the payouts appear here once the operator runs the API with the Bloxchain account and PayoutVault addresses (see <code className="data-sm">packages/treasury</code>). For a local demo, run <code className="data-sm">domino sim</code>.
            </>
          }
        />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {[
          ["Timelocked", "Every payout is requested by the settler and held before a separate approver can release it."],
          ["Capped", "The vault enforces a per-payout cap and an epoch cap. Over-cap requests revert with OverPayoutCap / OverEpochCap."],
          ["Payees only", "Agents hold no roles. Paying any address that is not a registered payee reverts with NotPayee."],
        ].map(([k, v]) => (
          <div key={k} className="rounded-[var(--radius-md)] border border-line-700 p-4">
            <div className="slug text-fg-300">{k}</div>
            <p className="mt-1 body-sm text-fg-400">{v}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function TreasurySkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-12 w-72" />
      <div className="grid gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <SkeletonRows rows={6} />
    </div>
  );
}
