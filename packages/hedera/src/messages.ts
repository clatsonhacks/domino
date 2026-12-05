import { createHash } from "node:crypto";
import {
  canonicalJson,
  type ChainSpec,
  type CommitMessage,
  type Resolution,
  type RevealMessage,
} from "@domino/core";

/**
 * Every message on a chain's HCS topic. In order of the chain's life:
 * register -> commit (before deadline) -> resolution (per node) -> reveal -> grade.
 */
export interface RegisterMessage {
  type: "register";
  spec: ChainSpec;
  specHash: string;
}

export interface ResolutionMessage {
  type: "resolution";
  chainId: string;
  nodeId: string;
  resolution: Resolution;
  evidence: { source: string; publishTime: number; updateHash: string; price: number }[];
}

export interface GradeMessage {
  type: "grade";
  chainId: string;
  agentId: string;
  /** Joint log score and per-link skill vs baseline. */
  total: number;
  links: { nodeId: string; linkType: string; logScore: number; skill: number }[];
  /** Reward in token base units (e.g. USDC 6 decimals) to be relayed to the treasury. */
  rewardUnits: string;
}

export type DominoMessage = RegisterMessage | CommitMessage | RevealMessage | ResolutionMessage | GradeMessage;

export function specHash(spec: ChainSpec): string {
  return createHash("sha256").update(canonicalJson(spec)).digest("hex");
}

export function makeRegister(spec: ChainSpec): RegisterMessage {
  return { type: "register", spec, specHash: specHash(spec) };
}

export function encodeMessage(msg: DominoMessage): Uint8Array {
  return new TextEncoder().encode(canonicalJson(msg));
}

export function decodeMessage(bytes: Uint8Array | string): DominoMessage | null {
  try {
    const text = typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text) as { type?: unknown };
    if (
      parsed &&
      typeof parsed === "object" &&
      ["register", "commit", "reveal", "resolution", "grade"].includes(parsed.type as string)
    ) {
      return parsed as DominoMessage;
    }
    return null;
  } catch {
    return null;
  }
}
