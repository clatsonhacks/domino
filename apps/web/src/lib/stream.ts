"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";
import { API_BASE, qk } from "./api";
import type { ChainListItem } from "./types";

export type StreamStatus = "connecting" | "open" | "down";

interface StreamStore {
  status: StreamStatus;
  lastEventAt: number | null;
  headSeq: Record<string, number>;
  /** Highest sequence number seen across all topics (shown in the network pill). */
  maxSeq: number;
  set(p: Partial<StreamStore>): void;
}

export const useStreamStore = create<StreamStore>((set) => ({
  status: "connecting",
  lastEventAt: null,
  headSeq: {},
  maxSeq: 0,
  set: (p) => set(p),
}));

/**
 * One EventSource for the whole app. `event: chain` carries a ChainListItem whenever a
 * topic grows; we patch the list cache and invalidate the affected chain, agents and trades.
 */
export function useDominoStream(): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const store = useStreamStore.getState();

    const connect = () => {
      store.set({ status: "connecting" });
      es = new EventSource(`${API_BASE}/api/stream`);
      es.onopen = () => {
        attempts = 0;
        useStreamStore.getState().set({ status: "open", lastEventAt: Date.now() });
      };
      es.addEventListener("chain", (ev) => {
        let item: ChainListItem;
        try {
          item = JSON.parse((ev as MessageEvent<string>).data) as ChainListItem;
        } catch {
          return;
        }
        const s = useStreamStore.getState();
        const prev = s.headSeq[item.chainId];
        s.set({
          lastEventAt: Date.now(),
          status: "open",
          headSeq: { ...s.headSeq, [item.chainId]: item.lastSeq },
          maxSeq: Math.max(s.maxSeq, item.lastSeq),
        });
        qc.setQueryData<ChainListItem[]>(qk.chains, (old) => {
          if (!old) return old;
          const i = old.findIndex((c) => c.chainId === item.chainId);
          if (i < 0) return [...old, item];
          const next = old.slice();
          next[i] = item;
          return next;
        });
        if (prev !== undefined && prev !== item.lastSeq) {
          void qc.invalidateQueries({ queryKey: qk.chain(item.chainId) });
          void qc.invalidateQueries({ queryKey: qk.agents });
          void qc.invalidateQueries({ queryKey: ["agent"] });
          void qc.invalidateQueries({ queryKey: qk.trades });
          void qc.invalidateQueries({ queryKey: qk.treasury });
        } else if (prev === undefined) {
          // First time we see this chain on the stream: make sure the list knows it.
          void qc.invalidateQueries({ queryKey: qk.chains, refetchType: "none" });
        }
      });
      es.onerror = () => {
        es?.close();
        useStreamStore.getState().set({ status: "down" });
        attempts++;
        retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempts));
      };
    };
    connect();
    return () => {
      clearTimeout(retry);
      es?.close();
    };
  }, [qc]);
}
