import { Client } from "@hashgraph/sdk";
import {
  createChainTopic,
  makeClient,
  readTopic,
  submit,
  type DominoMessage,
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
 * Mirror-node reader with a short cache and incremental fetches: after the first read
 * only messages with a higher sequence number are requested.
 */
export class MirrorReader implements TopicReader {
  private readonly cache = new Map<string, { at: number; records: TopicRecord[] }>();
  constructor(
    private readonly mirrorUrl: string,
    private readonly ttlMs = 4000,
  ) {}

  async read(topicId: string): Promise<TopicRecord[]> {
    const hit = this.cache.get(topicId);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.records;
    const last = hit?.records.at(-1)?.sequenceNumber;
    const fresh = await readTopic(topicId, { mirrorUrl: this.mirrorUrl, afterSequence: last });
    const records = hit ? [...hit.records, ...fresh.filter((r) => r.sequenceNumber > (last ?? 0))] : fresh;
    this.cache.set(topicId, { at: Date.now(), records });
    return records;
  }

  invalidate(topicId: string) {
    const hit = this.cache.get(topicId);
    if (hit) hit.at = 0;
  }
}
