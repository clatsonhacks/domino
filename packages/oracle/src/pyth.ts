import { createHash } from "node:crypto";
import type { PricePoint } from "@domino/core";

export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface PythClientOptions {
  baseUrl?: string;
  apiKey?: string;
  /**
   * Header used to send the API key. Hermes has required a key since Aug 2026;
   * confirm the header name in Pyth's docs for your key type.
   */
  apiKeyHeader?: string;
  fetch?: FetchLike;
}

/** A price print plus the signed update it came from, so anyone can re-check a resolution. */
export interface PythPrint extends PricePoint {
  feedId: string;
  /** sha256 of the signed update bytes returned by Hermes (posted to HCS as evidence). */
  updateHash: string;
  /** The signed update payload (hex) for on-chain verification if needed. */
  updateData: string[];
}

interface HermesParsed {
  id: string;
  price: { price: string; conf: string; expo: number; publish_time: number };
}
interface HermesResponse {
  binary?: { encoding: string; data: string[] };
  parsed?: HermesParsed[];
}

const strip0x = (id: string) => id.toLowerCase().replace(/^0x/, "");

/** Convert Pyth's fixed-point integer representation to a float. */
export function scalePrice(raw: string, expo: number): number {
  return Number(raw) * 10 ** expo;
}

export class PythClient {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly fetchImpl: FetchLike;

  constructor(opts: PythClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? "https://hermes.pyth.network").replace(/\/$/, "");
    this.headers = opts.apiKey ? { [opts.apiKeyHeader ?? "x-api-key"]: opts.apiKey } : {};
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  }

  /** Latest prints for the given feeds. */
  async latest(feedIds: string[]): Promise<PythPrint[]> {
    return this.get(`/v2/updates/price/latest?${this.idsQuery(feedIds)}`, feedIds);
  }

  /** Prints at (the first publish time at or after) a unix timestamp in seconds. */
  async at(feedIds: string[], unixSec: number): Promise<PythPrint[]> {
    return this.get(`/v2/updates/price/${Math.floor(unixSec)}?${this.idsQuery(feedIds)}`, feedIds);
  }

  private idsQuery(feedIds: string[]): string {
    if (feedIds.length === 0) throw new Error("no feed ids");
    return feedIds.map((id) => `ids[]=${strip0x(id)}`).join("&") + "&parsed=true&encoding=hex";
  }

  private async get(path: string, feedIds: string[]): Promise<PythPrint[]> {
    const res = await this.fetchImpl(this.baseUrl + path, { headers: this.headers });
    if (!res.ok) {
      const hint = res.status === 401 || res.status === 403 ? " (check PYTH_API_KEY)" : "";
      throw new Error(`Hermes request failed: HTTP ${res.status}${hint}`);
    }
    const body = (await res.json()) as HermesResponse;
    const updateData = body.binary?.data ?? [];
    const updateHash = createHash("sha256").update(updateData.join("")).digest("hex");
    const parsed = body.parsed ?? [];
    return feedIds.map((id) => {
      const p = parsed.find((x) => strip0x(x.id) === strip0x(id));
      if (!p) throw new Error(`Hermes returned no price for feed ${id}`);
      return {
        feedId: `0x${strip0x(id)}`,
        price: scalePrice(p.price.price, p.price.expo),
        conf: scalePrice(p.price.conf, p.price.expo),
        publishTime: p.price.publish_time,
        updateHash,
        updateData,
      };
    });
  }
}
