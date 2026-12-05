import { ENTITLED_FEEDS, PYTH_FEEDS } from "@domino/core";

export const dynamic = "force-dynamic";

const TTL_MS = 30_000;
let cache: { at: number; body: unknown; status: number } | undefined;

/**
 * Server-side proxy for the ticker tape. Hermes needs PYTH_API_KEY (Bearer) and does not send
 * CORS headers on errors, so the browser never calls it directly and the key never ships.
 * Only feeds the key can read are requested (one unreadable feed fails the whole request), and
 * the answer is cached for 30 s so the ticker never eats into the resolver's Hermes rate limit.
 */
export async function GET() {
  if (cache && Date.now() - cache.at < TTL_MS) return Response.json(cache.body, { status: cache.status, headers: { "Cache-Control": "public, max-age=15" } });
  const base = (process.env.PYTH_HERMES_URL ?? "https://hermes.pyth.network").replace(/\/$/, "");
  const key = process.env.PYTH_API_KEY;
  const ids = ENTITLED_FEEDS.map((s) => `ids%5B%5D=${PYTH_FEEDS[s]}`).join("&");
  let body: unknown;
  let status = 200;
  try {
    const res = await fetch(`${base}/v2/updates/price/latest?${ids}&parsed=true&encoding=hex`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
    if (!res.ok) {
      status = 502;
      body = { error: res.status === 401 || res.status === 403 ? "Hermes rejected the request (set PYTH_API_KEY for apps/web)" : `Hermes HTTP ${res.status}` };
    } else {
      body = { parsed: ((await res.json()) as { parsed?: unknown[] }).parsed ?? [] };
    }
  } catch (e) {
    status = 502;
    body = { error: `Hermes unreachable: ${(e as Error).message}` };
  }
  cache = { at: Date.now(), body, status };
  return Response.json(body, { status, headers: { "Cache-Control": "public, max-age=15" } });
}
