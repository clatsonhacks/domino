"use client";

import { useHealth, useTreasury } from "@/lib/api";
import { useStreamStore } from "@/lib/stream";
import { TxLink } from "../proof/TxLink";

export function ProofFooter() {
  const health = useHealth();
  const treasury = useTreasury();
  const maxSeq = useStreamStore((s) => s.maxSeq);
  const t = treasury.data && treasury.data.configured ? treasury.data : undefined;
  const sha = process.env.NEXT_PUBLIC_BUILD_SHA ?? "dev";
  return (
    <footer className="mt-16 border-t border-line-700">
      <div className="mx-auto flex min-h-9 max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 micro text-fg-400 md:px-5 xl:px-8">
        <span className="slug text-fg-500">PROOF</span>
        {health.data?.registryTopic ? (
          <span className="inline-flex items-center gap-1">
            registry <TxLink chain="hedera" kind="topic" value={health.data.registryTopic} />
          </span>
        ) : (
          <span>registry —</span>
        )}
        <span>head HCS #{maxSeq.toLocaleString("en-US")} across chain topics</span>
        {t && (
          <span className="inline-flex items-center gap-1">
            vault <TxLink chain="base" kind="address" value={t.vault.address} baseUrl={t.explorerBaseUrl} />
          </span>
        )}
        {health.data?.network === "sim" && <span className="text-amber-400">SIMULATION NETWORK · synthetic data</span>}
        <span className="ml-auto">build {sha}</span>
      </div>
    </footer>
  );
}
