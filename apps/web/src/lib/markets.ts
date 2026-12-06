"use client";

import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { API_BASE, ApiError, apiGet } from "./api";

/** Domino Markets data and the agent endpoints. */

export interface MarketEvent {
  id: string;
  label: string;
  probability: number;
  resolved: "happened" | "did not happen" | null;
}

export interface MarketListItem {
  network: "hedera-testnet" | "base-sepolia";
  address: string;
  url: string;
  view: { status: "Pending" | "Open" | "Settled" | "Cancelled"; chainId: string; nodePrices: string[]; resolvedMask: number; outcomeMask: number; b: string; feeBps: number };
  chain?: { chainId: string; title: string; topicId: string; nodes: { id: string; label: string }[] };
}

export interface MarketDetail {
  market: string;
  network: string;
  url: string;
  chainId: string;
  title?: string;
  status: string;
  events: MarketEvent[];
  liquidity_b: string;
  feePercent: number;
  makerWorstCaseLoss: string;
  paths: { path: string; probability: number }[];
  explanation:
    | null
    | { note: string }
    | {
        consensus?: { first: { event: string; probability: number }; links: { event: string; ifPreviousHappened: number; ifItDidNot: number }[] };
        baseline?: { first: { event: string; probability: number }; links: { event: string; ifPreviousHappened: number; ifItDidNot: number }[] };
        agents: { agent: string; abstained: string | null; summary: string | null }[];
        critic: string | null;
      };
}

export const useMarkets = () =>
  useQuery<MarketListItem[], ApiError>({ queryKey: ["markets"], queryFn: ({ signal }) => apiGet("/api/markets", signal), refetchInterval: 15_000 });

export const useMarket = (address: string) =>
  useQuery<MarketDetail, ApiError>({ queryKey: ["market", address], queryFn: ({ signal }) => apiGet(`/api/markets/${address}`, signal), refetchInterval: 10_000 });

/** The user's Domino API key, kept in this browser only. */
export const useAgentKey = create<{ key: string | null; setKey(k: string | null): void }>()(
  persist((set) => ({ key: null, setKey: (key) => set({ key }) }), { name: "domino-agent-key" }),
);

export async function apiPost<T>(path: string, body: unknown, key?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(`Domino API unreachable at ${API_BASE}`, 0);
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? `HTTP ${res.status}`, res.status);
  return data;
}

export type ToolResult<T = unknown> = { ok: true; result: T } | { ok: false; error: string };

export function callAgentTool<T = unknown>(name: string, input: unknown, key: string | null): Promise<ToolResult<T>> {
  return fetch(`${API_BASE}/api/agent/tool`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ name, input }),
  }).then(async (r) => {
    const body = (await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }))) as ToolResult<T> & { error?: string };
    if (r.status === 401) return { ok: false, error: body.error ?? "invalid Domino API key" };
    return body;
  });
}

export const pct = (p: number) => `${p.toFixed(p >= 10 ? 0 : 1)}%`;
export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export interface AccountInfo {
  address: string;
  network: string;
  /** USDC balance (2 decimals). */
  usdc: string;
  limits: { perTrade: string; daily: string; killed: boolean; allowedMarkets: string[] | "all" };
  today: { spent: string; launches: number };
  rules: { id: string; kind: string; price: number; market: string; will?: string; status?: string[]; action?: string }[];
  recentRuleResults?: { rule: string; kind: string; firedAt: string; result: string }[];
  positions: { market: string; title: string; status: string; holdings: { path: string; shares: string; value: string }[] }[];
}

/** The connected agent account (balance, limits, positions), or undefined when none is connected. */
export function useAccount() {
  const key = useAgentKey((s) => s.key);
  return useQuery<AccountInfo | undefined, ApiError>({
    queryKey: ["account", key],
    enabled: !!key,
    refetchInterval: 20_000,
    queryFn: async () => {
      const r = await callAgentTool<AccountInfo>("get_account", {}, key);
      if (!r.ok) throw new ApiError(r.error, 400);
      return r.result;
    },
  });
}
