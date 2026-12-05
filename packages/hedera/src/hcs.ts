import {
  AccountId,
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicId,
  TopicMessageSubmitTransaction,
} from "@hashgraph/sdk";
import { encodeMessage, type DominoMessage } from "./messages.js";

export interface HcsConfig {
  network: "testnet" | "mainnet";
  operatorId: string;
  operatorKey: string;
}

export function hcsConfigFromEnv(env: NodeJS.ProcessEnv = process.env): HcsConfig {
  const operatorId = env.HEDERA_OPERATOR_ID;
  const operatorKey = env.HEDERA_OPERATOR_KEY;
  if (!operatorId || !operatorKey) throw new Error("set HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY");
  const network = env.HEDERA_NETWORK === "mainnet" ? "mainnet" : "testnet";
  return { network, operatorId, operatorKey };
}

/**
 * Parse a Hedera private key. The portal hands out ECDSA keys as hex (optionally 0x-prefixed);
 * older tooling uses DER. 64 hex chars are treated as ECDSA, anything else as DER.
 */
export function parsePrivateKey(key: string): PrivateKey {
  const k = key.trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(k)) return PrivateKey.fromStringECDSA(k.replace(/^0x/, ""));
  return PrivateKey.fromStringDer(k);
}

export function makeClient(cfg: HcsConfig): Client {
  const client = cfg.network === "mainnet" ? Client.forMainnet() : Client.forTestnet();
  client.setOperator(AccountId.fromString(cfg.operatorId), parsePrivateKey(cfg.operatorKey));
  return client;
}

/**
 * Create a topic for one chain. Only the operator (the chain's registrar) may submit
 * when a submit key is set; leave it open so agents can commit from their own accounts.
 */
export async function createChainTopic(client: Client, memo: string): Promise<string> {
  const tx = await new TopicCreateTransaction().setTopicMemo(memo.slice(0, 100)).execute(client);
  const receipt = await tx.getReceipt(client);
  if (!receipt.topicId) throw new Error("topic creation returned no topic id");
  return receipt.topicId.toString();
}

/** Submit a Domino message; large messages (e.g. register, reveal) are chunked automatically. */
export async function submit(client: Client, topicId: string, msg: DominoMessage): Promise<{ sequenceNumber: number }> {
  const responses = await new TopicMessageSubmitTransaction()
    .setTopicId(TopicId.fromString(topicId))
    .setMessage(encodeMessage(msg))
    .setMaxChunks(20)
    .executeAll(client);
  // A chunked message counts from its last chunk (that is the sequence number readers see after
  // reassembly), so wait for every chunk and return the last one's sequence number.
  let sequenceNumber = 0;
  for (const r of responses) sequenceNumber = Number((await r.getReceipt(client)).topicSequenceNumber ?? 0);
  return { sequenceNumber };
}
