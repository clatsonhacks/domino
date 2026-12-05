"use client";

import { useQuery } from "@tanstack/react-query";
import { PYTH_FEEDS } from "@domino/core";

export interface TickerQuote {
  symbol: string;
  feedId: string;
  price: number;
  conf: number;
  publishTime: number;
  emaPrice: number;
}


interface HermesParsed {
  id: string;
  price: { price: string; conf: string; expo: number; publish_time: number };
  ema_price: { price: string; expo: number };
}

/**
 * Latest Pyth prints for the feeds Domino resolves against, read through the app's /api/prices
 * proxy (the Hermes key stays on the server). The tape shows change vs the EMA price, labelled as such.
 */
export function usePythTape() {
  return useQuery<TickerQuote[]>({
    queryKey: ["pyth", "latest"],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/prices", { signal });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
      const body = (await res.json()) as { parsed?: HermesParsed[] };
      const bySym = Object.entries(PYTH_FEEDS);
      return (body.parsed ?? []).map((p) => {
        const sym = bySym.find(([, id]) => id.slice(2).toLowerCase() === p.id.toLowerCase())?.[0] ?? p.id;
        const s = 10 ** p.price.expo;
        return {
          symbol: sym,
          feedId: p.id,
          price: Number(p.price.price) * s,
          conf: Number(p.price.conf) * s,
          publishTime: p.price.publish_time,
          emaPrice: Number(p.ema_price.price) * 10 ** p.ema_price.expo,
        };
      });
    },
    refetchInterval: 10_000,
    retry: 1,
    staleTime: 5_000,
  });
}
