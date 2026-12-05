import { PYTH_FEEDS } from "@domino/core";

export const dynamic = "force-dynamic";

/**
 * Server-side proxy for the ticker tape. Hermes needs PYTH_API_KEY (Bearer) and does not send
 * CORS headers on errors, so the browser never calls it directly and the key never ships.
 */
export async function GET() {
  const base = (process.env.PYTH_HERMES_URL ?? "https://hermes.pyth.network").replace(/\/$/, "");
  const key = process.env.PYTH_API_KEY;
  const ids = Object.values(PYTH_FEEDS)
    .map((id) => `ids%5B%5D=${id}`)
    .join("&");
  try {
    const res = await fetch(`${base}/v2/updates/price/latest?${ids}&parsed=true&encoding=hex`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      next: { revalidate: 5 },
    });
    if (!res.ok) {
      return Response.json({ error: res.status === 401 || res.status === 403 ? "Hermes rejected the request (set PYTH_API_KEY for apps/web)" : `Hermes HTTP ${res.status}` }, { status: 502 });
    }
    const body = (await res.json()) as { parsed?: unknown[] };
    return Response.json({ parsed: body.parsed ?? [] }, { headers: { "Cache-Control": "public, max-age=5" } });
  } catch (e) {
    return Response.json({ error: `Hermes unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}
