import { Client } from "@hashgraph/sdk";
import {
  assemble,
  createChainTopic,
  makeClient,
  readTopicRaw,
  submit,
  type DominoMessage,
  type MirrorMessage,
  type TopicRecord,
} from "@domino/hedera";
import type { Signer } from "./config.js";

/** Writes to Hedera. Faked in tests. */
export interface HcsWriter {
  createTopic(memo: string): Promise<string>;
  submit(as: Signer, topicId: string, msg: DominoMessage): Promise<{ sequenceNumber: number }>;
}

/** Reads topics from a mirror node. Faked in tests. */
export interface TopicReader {
  read(topicId: string): Promise<TopicRecord[]>;
}

export class HederaWriter implements HcsWriter {
  private readonly clients = new Map<string, Client>();
  constructor(
    private readonly network: "testnet" | "mainnet",
    private readonly operator: Signer,
  ) {}

  private client(as: Signer): Client {
    let c = this.clients.get(as.accountId);
    if (!c) {
      c = makeClient({ network: this.network, operatorId: as.accountId, operatorKey: as.privateKey });
      this.clients.set(as.accountId, c);
    }
    return c;
  }

  createTopic(memo: string): Promise<string> {
    return createChainTopic(this.client(this.operator), memo);
  }

  submit(as: Signer, topicId: string, msg: DominoMessage) {
    return submit(this.client(as), topicId, msg);
  }

  close() {
    for (const c of this.clients.values()) c.close();
  }
}

/**
 * Mirror-node reader with a short cache and incremental fetches: after the first read only
 * rows with a higher sequence number are requested. Raw chunk rows are cached and the whole
 * topic is re-assembled, so a chunked message interleaved with others is never lost.
 */
export class MirrorReader implements TopicReader {
  private readonly cache = new Map<string, { at: number; raw: MirrorMessage[]; records: TopicRecord[] }>();
  constructor(
    private readonly mirrorUrl: string,
    private readonly ttlMs = 4000,
  ) {}

  async read(topicId: string): Promise<TopicRecord[]> {
    const hit = this.cache.get(topicId);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.records;
    const last = hit?.raw.at(-1)?.sequence_number;
    const fresh = await readTopicRaw(topicId, { mirrorUrl: this.mirrorUrl, afterSequence: last });
    const raw = hit ? [...hit.raw, ...fresh.filter((r) => r.sequence_number > (last ?? 0))] : fresh;
    const records = assemble(raw);
    this.cache.set(topicId, { at: Date.now(), raw, records });
    return records;
  }

  invalidate(topicId: string) {
    const hit = this.cache.get(topicId);
    if (hit) hit.at = 0;
  }
}
