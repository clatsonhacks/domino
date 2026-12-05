import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeCommit, makeReveal, newSalt, type ChainForecast, type CommitMessage, type RevealMessage } from "@domino/core";

/**
 * Local store for commit secrets. A commit is useless without its salt, and the
 * salt must stay private until the reveal, so it lives only on the agent operator's disk.
 */
export interface SealedForecast {
  chainId: string;
  agentId: string;
  forecast: ChainForecast;
  salt: string;
  commit: CommitMessage;
  /** HCS sequence number of the commit once submitted. */
  commitSeq?: number;
  commitTopic?: string;
  revealSeq?: number;
}

export class CommitStore {
  constructor(private readonly dir: string) {}

  private path(chainId: string, agentId: string) {
    return join(this.dir, chainId, `${agentId}.json`);
  }

  /** Create (or return the existing) sealed forecast. Never re-seals: one commit per agent per chain. */
  async seal(forecast: ChainForecast): Promise<SealedForecast> {
    const existing = await this.get(forecast.chainId, forecast.agentId);
    if (existing) return existing;
    const salt = newSalt();
    const sealed: SealedForecast = {
      chainId: forecast.chainId,
      agentId: forecast.agentId,
      forecast,
      salt,
      commit: makeCommit(forecast, salt),
    };
    await this.save(sealed);
    return sealed;
  }

  async save(s: SealedForecast): Promise<void> {
    await mkdir(join(this.dir, s.chainId), { recursive: true });
    await writeFile(this.path(s.chainId, s.agentId), JSON.stringify(s, null, 2), { mode: 0o600 });
  }

  async get(chainId: string, agentId: string): Promise<SealedForecast | undefined> {
    try {
      return JSON.parse(await readFile(this.path(chainId, agentId), "utf8")) as SealedForecast;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
  }

  async list(chainId: string): Promise<SealedForecast[]> {
    let files: string[];
    try {
      files = await readdir(join(this.dir, chainId));
    } catch {
      return [];
    }
    const out: SealedForecast[] = [];
    for (const f of files.filter((x) => x.endsWith(".json"))) {
      out.push(JSON.parse(await readFile(join(this.dir, chainId, f), "utf8")) as SealedForecast);
    }
    return out;
  }

  reveal(s: SealedForecast): RevealMessage {
    return makeReveal(s.forecast, s.salt);
  }
}
