import { decodeMessage, type DominoMessage } from "./messages.js";

type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface TopicRecord {
  sequenceNumber: number;
  /** Consensus timestamp as "seconds.nanos". */
  consensusTimestamp: string;
  payerAccountId: string;
  message: DominoMessage;
}

export interface MirrorMessage {
  consensus_timestamp: string;
  sequence_number: number;
  payer_account_id: string;
  message: string; // base64
  chunk_info?: {
    initial_transaction_id?: { account_id: string; transaction_valid_start: string; nonce?: number };
    number: number;
    total: number;
  } | null;
}

/** Base64 decode without Node's Buffer, so the ledger can be rebuilt in a browser. */
export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Convert a consensus timestamp "seconds.nanos" to milliseconds. */
export function consensusMs(ts: string): number {
  const [s, n = "0"] = ts.split(".");
  return Number(s) * 1000 + Math.floor(Number(n.padEnd(9, "0")) / 1e6);
}

/** Consensus timestamp as integer nanoseconds (exact; no float rounding). */
export function consensusNs(ts: string): bigint {
  const [s, n = "0"] = ts.split(".");
  return BigInt(s!) * 1_000_000_000n + BigInt(n.padEnd(9, "0").slice(0, 9));
}

/** True when the consensus timestamp is at or before the instant `ms` (exact to the nanosecond). */
export function atOrBefore(ts: string, ms: number): boolean {
  return consensusNs(ts) <= BigInt(ms) * 1_000_000n;
}

/**
 * Read every message on a topic from the public mirror node, reassembling chunked
 * messages. The mirror node is untrusted only for availability: ordering and
 * timestamps come from consensus and can be cross-checked on any mirror.
 */
export async function readTopic(
  topicId: string,
  opts: { mirrorUrl?: string; fetch?: FetchLike; afterSequence?: number } = {},
): Promise<TopicRecord[]> {
  return assemble(await readTopicRaw(topicId, opts));
}

/**
 * Raw mirror rows (one per chunk). Incremental readers should cache these and re-assemble,
 * because a multi-chunk message can be interleaved with other messages: resuming after the
 * last *assembled* record would skip its earlier chunks.
 */
export async function readTopicRaw(
  topicId: string,
  opts: { mirrorUrl?: string; fetch?: FetchLike; afterSequence?: number } = {},
): Promise<MirrorMessage[]> {
  const base = (opts.mirrorUrl ?? "https://testnet.mirrornode.hedera.com").replace(/\/$/, "");
  const fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const raw: MirrorMessage[] = [];
  const after = opts.afterSequence ? `&sequencenumber=gt:${opts.afterSequence}` : "";
  let next: string | null = `/api/v1/topics/${topicId}/messages?limit=100&order=asc${after}`;
  while (next) {
    const res = await fetchImpl(base + next);
    if (!res.ok) throw new Error(`mirror node request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { messages?: MirrorMessage[]; links?: { next?: string | null } };
    raw.push(...(body.messages ?? []));
    next = body.links?.next ?? null;
  }
  return raw;
}

export function assemble(raw: MirrorMessage[]): TopicRecord[] {
  const out: TopicRecord[] = [];
  const pending = new Map<string, MirrorMessage[]>();
  for (const m of raw) {
    const ci = m.chunk_info;
    if (!ci || ci.total <= 1) {
      const msg = decodeMessage(fromBase64(m.message));
      if (msg) out.push(toRecord(m, msg));
      continue;
    }
    const id = ci.initial_transaction_id;
    const key = id ? `${id.account_id}@${id.transaction_valid_start}#${id.nonce ?? 0}` : `${m.payer_account_id}?`;
    const parts = pending.get(key) ?? [];
    parts.push(m);
    pending.set(key, parts);
    if (parts.length === ci.total) {
      parts.sort((a, b) => (a.chunk_info!.number - b.chunk_info!.number));
      const chunks = parts.map((p) => fromBase64(p.message));
      const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let off = 0;
      for (const c of chunks) {
        bytes.set(c, off);
        off += c.length;
      }
      const msg = decodeMessage(bytes);
      // The message counts from its last chunk's consensus time.
      if (msg) out.push(toRecord(parts[parts.length - 1]!, msg));
      pending.delete(key);
    }
  }
  return out.sort((a, b) => a.sequenceNumber - b.sequenceNumber);
}

function toRecord(m: MirrorMessage, message: DominoMessage): TopicRecord {
  return {
    sequenceNumber: m.sequence_number,
    consensusTimestamp: m.consensus_timestamp,
    payerAccountId: m.payer_account_id,
    message,
  };
}
