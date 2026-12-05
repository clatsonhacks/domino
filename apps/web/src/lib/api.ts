"use client";

import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type {
  AgentDetailResponse,
  AgentSummary,
  ChainListItem,
  ChainView,
  Health,
  TimelineItem,
  TradeListItem,
  TreasuryStatusResponse,
} from "./types";

export const API_BASE = (process.env.NEXT_PUBLIC_DOMINO_API ?? "http://localhost:8787").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { signal, cache: "no-store" });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(`Domino API unreachable at ${API_BASE}`, 0);
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

export const qk = {
  health: ["health"] as const,
  chains: ["chains"] as const,
  chain: (id: string) => ["chain", id] as const,
  timeline: (id: string) => ["chain", id, "timeline"] as const,
  agents: ["agents"] as const,
  agent: (id: string) => ["agent", id] as const,
  trades: ["trades"] as const,
  treasury: ["treasury"] as const,
};

type Opts<T> = Omit<UseQueryOptions<T, ApiError>, "queryKey" | "queryFn">;

const retry = (count: number, err: ApiError) => err.status !== 404 && count < 2;

export const useHealth = (o?: Opts<Health>) =>
  useQuery<Health, ApiError>({ queryKey: qk.health, queryFn: ({ signal }) => apiGet("/api/health", signal), refetchInterval: 15_000, retry, ...o });

export const useChains = (o?: Opts<ChainListItem[]>) =>
  useQuery<ChainListItem[], ApiError>({ queryKey: qk.chains, queryFn: ({ signal }) => apiGet("/api/chains", signal), refetchInterval: 20_000, retry, ...o });

export const useChain = (id: string, o?: Opts<ChainView>) =>
  useQuery<ChainView, ApiError>({
    queryKey: qk.chain(id),
    queryFn: ({ signal }) => apiGet(`/api/chains/${encodeURIComponent(id)}`, signal),
    refetchInterval: 15_000,
    retry,
    ...o,
  });

export const useTimelineAfter = (id: string, after: number, o?: Opts<TimelineItem[]>) =>
  useQuery<TimelineItem[], ApiError>({
    queryKey: [...qk.timeline(id), after],
    queryFn: ({ signal }) => apiGet(`/api/chains/${encodeURIComponent(id)}/timeline?after=${after}`, signal),
    retry,
    ...o,
  });

export const useAgents = (o?: Opts<AgentSummary[]>) =>
  useQuery<AgentSummary[], ApiError>({ queryKey: qk.agents, queryFn: ({ signal }) => apiGet("/api/agents", signal), refetchInterval: 30_000, retry, ...o });

export const useAgent = (id: string, o?: Opts<AgentDetailResponse>) =>
  useQuery<AgentDetailResponse, ApiError>({
    queryKey: qk.agent(id),
    queryFn: ({ signal }) => apiGet(`/api/agents/${encodeURIComponent(id)}`, signal),
    refetchInterval: 30_000,
    retry,
    ...o,
  });

export const useTrades = (o?: Opts<TradeListItem[]>) =>
  useQuery<TradeListItem[], ApiError>({ queryKey: qk.trades, queryFn: ({ signal }) => apiGet("/api/trades", signal), refetchInterval: 20_000, retry, ...o });

export const useTreasury = (o?: Opts<TreasuryStatusResponse>) =>
  useQuery<TreasuryStatusResponse, ApiError>({
    queryKey: qk.treasury,
    queryFn: ({ signal }) => apiGet("/api/treasury", signal),
    refetchInterval: 10_000,
    retry,
    ...o,
  });
