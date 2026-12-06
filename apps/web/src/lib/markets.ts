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

export type Category = "sports" | "politics" | "economy" | "crypto";

export interface MarketListItem {
  network: "hedera-testnet" | "hedera-tusdc" | "base-sepolia";
  /** What a share pays in: USDC (Circle's) or tUSDC (Domino's free test dollar). */
  currency?: string;
  address: string;
  url: string;
  view: { status: "Pending" | "Open" | "Settled" | "Cancelled"; chainId: string; nodePrices: string[]; resolvedMask: number; outcomeMask: number; b: string; feeBps: number };
  chain?: { chainId: string; title: string; topicId: string; category?: Category; nodes: { id: string; label: string }[] };
}

/** Show the currency a market pays in: test dollars get a plain-words name. */
export const currencyName = (c?: string) => (c === "tUSDC" ? "test $" : "USDC");
export const isTestDollar = (c?: string) => c === "tUSDC";

export interface MarketDetail {
  market: string;
  network: string;
  currency?: string;
  category?: Category;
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

/** One agent account this browser knows: its key (kept here only), and how to recognise it. */
export interface SavedAgent {
  key: string;
  address?: string;
  name?: string | null;
  purpose?: string | null;
  createdAt?: string;
}

/**
 * The user's Domino API keys, kept in this browser only: the active one (`key`) and every agent
 * created or connected here, so an older agent stays one click away after making a new one.
 */
export const useAgentKey = create<{
  key: string | null;
  agents: SavedAgent[];
  setKey(k: string | null, info?: Omit<SavedAgent, "key">): void;
  remember(key: string, info: Omit<SavedAgent, "key">): void;
  forget(key: string): void;
}>()(
  persist(
    (set, get) => ({
      key: null,
      agents: [],
      setKey: (key, info) => {
        if (key) get().remember(key, info ?? {});
        set({ key });
      },
      remember: (key, info) =>
        set((s) => {
          const old = s.agents.find((a) => a.key === key);
          const next = { ...old, ...Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined)), key };
          if (old && JSON.stringify(old) === JSON.stringify(next)) return s;
          return { agents: old ? s.agents.map((a) => (a.key === key ? next : a)) : [...s.agents, next] };
        }),
      forget: (key) => set((s) => ({ agents: s.agents.filter((a) => a.key !== key), key: s.key === key ? null : s.key })),
    }),
    {
      name: "domino-agent-key",
      version: 1,
      // v0 stored only the active key: carry it into the list.
      migrate: (p) => {
        const s = (p ?? {}) as { key?: string | null; agents?: SavedAgent[] };
        return { key: s.key ?? null, agents: s.agents ?? (s.key ? [{ key: s.key }] : []) } as never;
      },
    },
  ),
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
  name: string | null;
  purpose: string | null;
  profileBy: "user" | "agent" | null;
  createdAt: string;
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
