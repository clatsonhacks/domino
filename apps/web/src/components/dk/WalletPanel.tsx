"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { shortAddr } from "@/lib/markets";
import { claimTestDollars, connectWallet, disconnectWallet, HBAR_FAUCET, signPrepared, txUrl, USDC_FAUCET, useWallet, useWalletInfo } from "@/lib/wallet";
import { Pill } from "./Page";

const n = (s: string | undefined) => Number(s ?? 0);
/** "a=yes, b=no" → { a: true, b: false }: the full path, which is exactly what the holding is. */
const pathEvent = (path: string) => Object.fromEntries(path.split(", ").map((s) => s.split("=")).map(([k, v]) => [k!, v === "yes"]));

/** Your own wallet on Hedera testnet: USDC (to bet), HBAR (gas) and positions; sell and collect from the wallet. */
export function WalletPanel() {
  const address = useWallet((s) => s.address);
  const error = useWallet((s) => s.error);
  const { data, isLoading } = useWalletInfo();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; err?: string; tx?: string }>({});

  const run = async (id: string, tool: string, input: unknown, done: string) => {
    setBusy(id);
    setMsg({});
    try {
      const hs = await signPrepared(tool, input, (what) => setMsg({ ok: `confirm in your wallet: ${what}` }));
      setMsg({ ok: done, tx: hs[hs.length - 1] });
      void qc.invalidateQueries({ queryKey: ["wallet"] });
    } catch (e) {
      setMsg({ err: (e as Error).message.split("\n")[0] });
    } finally {
      setBusy(null);
    }
  };

  if (!address)
    return (
      <div className="dk-card">
        <div className="dk-card__head">
          <span className="dk-card__label">your wallet</span>
          <span className="dk-card__meta">metamask · hedera testnet</span>
        </div>
        <p className="dk-card__body">Connect MetaMask to trade from your own address, paying in USDC (or free test dollars on test-$ markets). Domino prepares each transaction; your wallet signs it. No account, no key handed over.</p>
        {error && <p className="dk-warn">{error}</p>}
        <button className="dk-btn" onClick={() => void connectWallet()}>
          Connect MetaMask
        </button>
      </div>
    );

  const noGas = data && data.hbar < 2;
  const noUsdc = data && data.usdc < 1;
  return (
    <div className="dk-card">
      <div className="dk-card__head">
        <span className="dk-card__label">your wallet</span>
        <span className="dk-card__meta">
          <a className="dk-link" href={`https://hashscan.io/testnet/account/${address}`} target="_blank" rel="noreferrer">
            {shortAddr(address)} ↗
          </a>
        </span>
      </div>
      <div className="dk-kv">
        <span>USDC (testnet, to bet)</span>
        <span>{data ? data.usdc.toFixed(2) : "…"}</span>
      </div>
      <div className="dk-kv">
        <span>Test dollars (tUSDC, for test-$ markets)</span>
        <span>{data ? data.tusdc.toFixed(2) : "…"}</span>
      </div>
      <div className="dk-kv">
        <span>HBAR (for gas)</span>
        <span>{data ? data.hbar.toFixed(2) : "…"}</span>
      </div>
      {noUsdc && (
        <p className="dk-warn">
          Markets pay in USDC. Get free testnet USDC at{" "}
          <a className="dk-link" href={USDC_FAUCET} target="_blank" rel="noreferrer">
            Circle&apos;s faucet ↗
          </a>{" "}
          (choose Hedera Testnet, paste your 0x address).
        </p>
      )}
      {noGas && (
        <p className="dk-warn">
          Each transaction costs a little HBAR for gas (about 1 for a buy). Get free testnet HBAR at the{" "}
          <a className="dk-link" href={HBAR_FAUCET} target="_blank" rel="noreferrer">
            Hedera faucet ↗
          </a>
          .
        </p>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        <button
          className="dk-btn is-sm"
          disabled={busy === "faucet"}
          onClick={async () => {
            setBusy("faucet");
            setMsg({});
            try {
              const hs = await claimTestDollars((what) => setMsg({ ok: `confirm in your wallet: ${what}` }));
              setMsg({ ok: "1,000 test dollars added", tx: hs[hs.length - 1] });
              void qc.invalidateQueries({ queryKey: ["wallet"] });
            } catch (e) {
              setMsg({ err: (e as Error).message.split(String.fromCharCode(10))[0] });
            } finally {
              setBusy(null);
            }
          }}
        >
          {busy === "faucet" ? "Claiming…" : "Get 1,000 test dollars"}
        </button>
        <button className="dk-btn is-ghost is-sm" onClick={() => void disconnectWallet()}>
          Disconnect
        </button>
      </div>
      {msg.err && <p className="dk-warn">{msg.err}</p>}
      {msg.ok && (
        <p className="dk-ok">
          {msg.ok}
          {msg.tx && (
            <>
              {" · "}
              <a className="dk-link" href={txUrl(msg.tx)} target="_blank" rel="noreferrer">
                hashscan ↗
              </a>
            </>
          )}
        </p>
      )}

      <div className="dk-card__label" style={{ marginTop: 22, marginBottom: 8 }}>
        positions {isLoading ? "· reading hedera…" : ""}
      </div>
      {data && data.positions.length === 0 && (
        <p className="dk-card__body">
          Nothing held yet. Pick a <Link href="/markets" className="dk-link">market</Link> and buy from the ticket.
        </p>
      )}
      {data?.positions.map((p) => (
        <div key={p.market} style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
            <Link href={`/markets/${p.market}`} className="dk-link">
              {p.title}
            </Link>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <Pill tone={p.status === "Open" ? "live" : p.status === "Settled" ? "good" : "quiet"}>{p.status.toLowerCase()}</Pill>
              {(p.status === "Settled" || p.status === "Cancelled") && (
                <button className="dk-btn is-sm" disabled={!!busy} onClick={() => void run(p.market, "prepare_redeem", { market: p.market }, "collected")}>
                  {busy === p.market ? "…" : p.status === "Settled" ? "Collect" : "Refund"}
                </button>
              )}
            </span>
          </div>
          {p.holdings.map((h) => (
            <div key={h.path} className="dk-kv" style={{ alignItems: "center" }}>
              <span className="dk-mono" style={{ fontSize: 11 }}>
                {h.path.split(", ").map((s) => (
                  <span key={s} className={s.endsWith("=yes") ? "dk-gain" : "dk-loss"} style={{ marginRight: 8 }}>
                    {s.replace("=", " ")}
                  </span>
                ))}
              </span>
              <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                {n(h.shares).toFixed(2)} sh · {n(h.value).toFixed(2)}
                {p.status === "Open" && (
                  <button
                    className="dk-btn is-ghost is-sm"
                    disabled={!!busy}
                    onClick={() => void run(p.market + h.path, "prepare_sell", { market: p.market, event: pathEvent(h.path), shares: Math.floor(n(h.shares) * 100) / 100 }, `sold ${n(h.shares).toFixed(2)} shares`)}
                  >
                    {busy === p.market + h.path ? "…" : "Sell"}
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
