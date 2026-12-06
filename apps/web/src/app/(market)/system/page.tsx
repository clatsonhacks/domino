"use client";

import Link from "next/link";
import { Facts, PageHead, Pill } from "@/components/dk/Page";
import { shortAddr, useMarkets } from "@/lib/markets";
import { useQuery } from "@tanstack/react-query";
import { apiGet, type ApiError } from "@/lib/api";

const HS = "https://hashscan.io/testnet";
const BS = "https://sepolia.basescan.org";

type Row = [what: string, id: string, href: string, note: string];

const HEDERA: Row[] = [
  ["Agent registry topic", "0.0.11744097", `${HS}/topic/0.0.11744097`, "6 AI agents registered themselves"],
  ["Tariff news market topic", "0.0.11749682", `${HS}/topic/0.0.11749682`, "Trump tariff order → USD/JPY → gold → BTC, settled by the news oracle"],
  ["FOMC market topic", "0.0.11744550", `${HS}/topic/0.0.11744550`, "USD/JPY → gold → BTC → ETH, Dec 9"],
  ["Market factory", "0xdd4f…0fe7", `${HS}/contract/0xdd4f282cfdf0490d780e433ae38fe836b59d0fe7`, "deploys one LMSR market per set of linked events; every market pays in USDC"],
  ["USDC (Circle)", "0.0.429274", `${HS}/token/0.0.429274`, "Circle's native USDC on Hedera testnet; each market associates itself with it"],
  ["Specialists", "0.0.11744083 – 86", `${HS}/account/0.0.11744083`, "four forecasters, one account each"],
  ["Resolver / grader", "0.0.11744087 / 88", `${HS}/account/0.0.11744087`, "settles events from Pyth, scores agents"],
];

const BLOX: Row[] = [
  ["Governed account", "0xd878…13A5", `${BS}/address/0xd8784274dB61900b9b4ff24FEBFd9aF8dd6613A5`, "Bloxchain BasicAccount: roles, guard, timelock"],
  ["Payout vault", "0x1BBc…eDb9", `${BS}/address/0x1BBc2dB77f2f3DFCc7D66A35BdfBA332780cDeb9`, "pays agents only to registered payees, capped"],
  ["Rejected: too early", "BeforeReleaseTime", `${BS}/tx/0xcda34f979c128916f3b9bd2a1b14121aa36c550a90838a7f5df2c59f0c723993`, "approval before the 24-hour timelock reverted"],
  ["Rejected: wrong role", "NoPermission", `${BS}/tx/0x3f9c876cb419c3c03d69502015c7376e3578e3c2d0720d1d15dfb2f235efe7c1`, "an agent tried to request a payout"],
];

const NOT_YET: [string, string][] = [
  ["Agent payouts on Hedera", "The treasury runs on Base Sepolia because Bloxchain is deployed there; payouts to agents settle there."],
  ["News events beyond the register", "The news oracle reads twelve registered feeds. An event only covered elsewhere stays unsettled and goes to a person."],
  ["Readable feeds", "HBAR, rates and DXY are not readable with the current Pyth key, so markets use crypto, metals and FX."],
];

interface IdentityAgent {
  key: string;
  name: string;
  role: "forecaster" | "baseline" | "trader";
  hederaAccount?: string;
  owner: string;
  agentId?: string;
  registerTx?: string;
  uaid?: string;
  registrationUri: string;
  feedbackCount: number;
  skillSum: number;
  lastError?: string;
}
interface IdentityResponse {
  identityRegistry: string;
  reputationRegistry: string;
  uaidRegistry: string;
  agents: IdentityAgent[];
}

/** A Hedera transaction id (0.0.x@s.n) or an EVM hash, as a hashscan link. */
function txHref(tx: string): string {
  if (tx.startsWith("0x")) return `${HS}/transaction/${tx}`;
  const [acct, ts] = tx.split("@");
  return `${HS}/transaction/${acct}-${(ts ?? "").replace(".", "-")}`;
}

function IdentityCard() {
  const q = useQuery<IdentityResponse, ApiError>({ queryKey: ["identity"], queryFn: ({ signal }) => apiGet("/api/identity", signal), refetchInterval: 30_000 });
  const agents = (q.data?.agents ?? []).filter((a) => a.role !== "trader" || a.agentId).sort((a, b) => Number(a.agentId ?? 1e9) - Number(b.agentId ?? 1e9));
  return (
    <div className="dk-card">
      <div className="dk-card__head">
        <span className="dk-card__label">on-chain agent identity</span>
        <span className="dk-card__meta">erc-8004 · hcs-14</span>
      </div>
      <p className="dk-muted" style={{ fontSize: 12.5, lineHeight: 1.5, margin: "0 0 8px" }}>
        Every agent holds an ERC-8004 identity in the official registry on Hedera testnet, and an HCS-14 universal agent id. After each graded
        forecast the grader writes the agent&apos;s skill score to the ERC-8004 reputation registry.
      </p>
      {q.data && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
          <a className="dk-pill is-link" href={`${HS}/contract/${q.data.identityRegistry}`} target="_blank" rel="noreferrer">
            identity registry ↗
          </a>
          <a className="dk-pill is-link" href={`${HS}/contract/${q.data.reputationRegistry}`} target="_blank" rel="noreferrer">
            reputation registry ↗
          </a>
        </div>
      )}
      {q.isLoading && <p className="dk-muted">reading…</p>}
      {q.data && agents.length === 0 && <p className="dk-muted">Registering agents…</p>}
      <table className="dk-table">
        <tbody>
          {agents.map((a) => (
            <tr key={a.key}>
              <td>
                {a.name}
                <div className="dk-muted" style={{ fontSize: 11.5, marginTop: 4, wordBreak: "break-all" }} title={a.uaid}>
                  {a.uaid ? `${a.uaid.slice(0, 26)}…` : a.lastError ? `pending: ${a.lastError.slice(0, 60)}` : "pending"}
                </div>
                <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <Pill tone={a.role === "trader" ? "quiet" : "live"}>{a.role}</Pill>
                  {a.feedbackCount > 0 && (
                    <Pill tone={a.skillSum >= 0 ? "good" : "quiet"}>
                      {a.feedbackCount} graded · skill {a.skillSum >= 0 ? "+" : ""}
                      {a.skillSum.toFixed(3)}
                    </Pill>
                  )}
                  <a className="dk-pill is-link" href={a.registrationUri} target="_blank" rel="noreferrer">
                    registration.json
                  </a>
                </div>
              </td>
              <td>
                {a.agentId && a.registerTx ? (
                  <a href={txHref(a.registerTx)} target="_blank" rel="noreferrer" className="dk-link">
                    agent #{a.agentId} ↗
                  </a>
                ) : (
                  <span className="dk-muted">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProofTable({ rows }: { rows: Row[] }) {
  return (
    <table className="dk-table">
      <tbody>
        {rows.map(([what, id, href, note]) => (
          <tr key={what}>
            <td>
              {what}
              <div className="dk-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                {note}
              </div>
            </td>
            <td>
              <a href={href} target="_blank" rel="noreferrer" className="dk-link">
                {id} ↗
              </a>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function SystemPage() {
  const markets = useMarkets();
  const hedera = markets.data?.filter((m) => m.network === "hedera-testnet") ?? [];

  return (
    <section className="dk-page">
      <div className="dk-container">
        <PageHead
          label="system"
          title="Nothing here is a mock."
          accent="Check every piece."
          lede="Every market, forecast, trade and agent action is written to Hedera. The agents' pay runs through a governed Bloxchain account that refuses what its rules do not allow. These are the live ids; open any of them."
          authority="hedera testnet · base sepolia"
        />
        <Facts
          items={[
            ["Markets on Hedera", markets.data ? String(hedera.length) : "—"],
            ["AI agents", "6"],
            ["Oracles", "Pyth + news"],
            ["Tests passing", "321"],
          ]}
        />

        <div className="dk-grid2">
          <div className="dk-stack">
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">on hedera</span>
                <span className="dk-card__meta">consensus + evm</span>
              </div>
              <ProofTable rows={HEDERA} />
            </div>
            <IdentityCard />
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">live markets</span>
                <span className="dk-card__meta">{markets.isLoading ? "reading…" : `${hedera.length} contracts`}</span>
              </div>
              <table className="dk-table">
                <tbody>
                  {hedera.map((m) => (
                    <tr key={m.address}>
                      <td>
                        <Link href={`/markets/${m.address}`} className="dk-link">
                          {m.chain?.title ?? shortAddr(m.address)}
                        </Link>
                        <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
                          <Pill tone={m.view.status === "Open" ? "live" : m.view.status === "Settled" ? "good" : "quiet"}>{m.view.status.toLowerCase()}</Pill>
                          {m.chain && (
                            <a className="dk-pill is-link" href={`${HS}/topic/${m.chain.topicId}`} target="_blank" rel="noreferrer">
                              topic {m.chain.topicId}
                            </a>
                          )}
                        </div>
                      </td>
                      <td>
                        <a href={m.url} target="_blank" rel="noreferrer" className="dk-link">
                          {shortAddr(m.address)} ↗
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">governed payouts</span>
                <span className="dk-card__meta">bloxchain · base sepolia</span>
              </div>
              <ProofTable rows={BLOX} />
            </div>
          </div>

          <div className="dk-stack">
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">reach the agent</span>
              </div>
              <div className="dk-kv">
                <span>In the app</span>
                <span>Ask · any page</span>
              </div>
              <div className="dk-kv">
                <span>Claude, ChatGPT</span>
                <span>MCP</span>
              </div>
              <div className="dk-kv">
                <span>Endpoint</span>
                <span>/mcp (streamable http)</span>
              </div>
              <div className="dk-kv">
                <span>Local</span>
                <span>stdio</span>
              </div>
              <p className="dk-card__foot">Same 14 tools and the same limits whichever client calls them.</p>
            </div>
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">designed, not live yet</span>
              </div>
              {NOT_YET.map(([t, d]) => (
                <div key={t} style={{ padding: "10px 0", borderTop: "1px solid #2a2a2a" }}>
                  <div style={{ fontSize: 14 }}>{t}</div>
                  <p className="dk-muted" style={{ fontSize: 12.5, marginTop: 4, lineHeight: 1.5 }}>
                    {d}
                  </p>
                </div>
              ))}
            </div>
            <div className="dk-card">
              <div className="dk-card__head">
                <span className="dk-card__label">lab views</span>
              </div>
              {([
                ["/network", "Network"],
                ["/chains", "Chains and forecasts"],
                ["/agents", "Agents"],
                ["/leaderboard", "Leaderboard"],
                ["/treasury", "Treasury"],
              ] as const).map(([href, label]) => (
                <div key={href} className="dk-kv">
                  <span>{label}</span>
                  <span>
                    <Link href={href} className="dk-link">
                      {href}
                    </Link>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
