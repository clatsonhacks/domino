import { assemble, encodeMessage, type DominoMessage, type TopicRecord } from "@domino/hedera";
import type { Signer } from "./config.js";
import type { HcsWriter, TopicReader } from "./io.js";

type RawMessage = Parameters<typeof assemble>[0][number];

/**
 * In-memory HCS for local simulation and tests. Messages are stored exactly as the mirror
 * node returns them (base64, consensus timestamps, payer), so every reader path — ledger,
 * grading, read model — runs the same code it runs against testnet.
 */
export class MemoryHcs implements HcsWriter, TopicReader {
  private readonly topics = new Map<string, RawMessage[]>();
  private nonce = 0;
  private nextId: number;

  constructor(firstTopicNum = 9000) {
    this.nextId = firstTopicNum;
  }

  async createTopic(): Promise<string> {
    const id = `0.0.${this.nextId++}`;
    this.topics.set(id, []);
    return id;
  }

  async submit(as: Signer, topicId: string, msg: DominoMessage): Promise<{ sequenceNumber: number }> {
    const raw = this.topics.get(topicId);
    if (!raw) throw new Error(`unknown topic ${topicId}`);
    const ms = Date.now();
    const nanos = (ms % 1000) * 1_000_000 + (++this.nonce % 1_000_000);
    raw.push({
      consensus_timestamp: `${Math.floor(ms / 1000)}.${String(nanos).padStart(9, "0")}`,
      sequence_number: raw.length + 1,
      payer_account_id: as.accountId,
      message: Buffer.from(encodeMessage(msg)).toString("base64"),
    });
    return { sequenceNumber: raw.length };
  }

  async read(topicId: string): Promise<TopicRecord[]> {
    return assemble(this.topics.get(topicId) ?? []);
  }
}
