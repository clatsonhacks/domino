import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

/**
 * Local relayer memory, keyed by gradeId. It is an optimisation and an audit aid, not the source of
 * truth: idempotency is re-derived from the chain (`vault.paid(gradeId)` and the Account's own
 * payout records) on every run, so a lost state file cannot cause a double payout request.
 */
const Entry = z.object({
  gradeId: z.string(),
  hcsTopicId: z.string(),
  gradeSeq: z.number().int().nonnegative(),
  chainId: z.string(),
  agentId: z.string(),
  payee: z.string(),
  amountUnits: z.string(),
  status: z.enum(["requested", "approved", "executed", "rejected", "cancelled"]),
  txId: z.string().optional(),
  requestTxHash: z.string().optional(),
  approveTxHash: z.string().optional(),
  cancelTxHash: z.string().optional(),
  detail: z.string().optional(),
  onChain: z.boolean().optional(),
  updatedAt: z.string(),
});
export type StateEntry = z.infer<typeof Entry>;

const File = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), Entry),
  /** txId -> hash of the approval tx that executed it (for revert-reason lookups). */
  approvals: z.record(z.string(), z.string()).default({}),
});
type FileShape = z.infer<typeof File>;

export interface TreasuryStateStore {
  get(gradeId: string): StateEntry | undefined;
  all(): StateEntry[];
  byTxId(txId: bigint): StateEntry | undefined;
  upsert(entry: Omit<StateEntry, "updatedAt">): StateEntry;
  recordApproval(txId: bigint, hash: string): void;
  approvalHash(txId: bigint): string | undefined;
  save(): Promise<void>;
}

export class MemoryStateStore implements TreasuryStateStore {
  protected data: FileShape = { version: 1, entries: {}, approvals: {} };

  get(gradeId: string) {
    return this.data.entries[gradeId.toLowerCase()];
  }
  all() {
    return Object.values(this.data.entries);
  }
  byTxId(txId: bigint) {
    return this.all().find((e) => e.txId === txId.toString());
  }
  upsert(entry: Omit<StateEntry, "updatedAt">): StateEntry {
    const key = entry.gradeId.toLowerCase();
    const merged: StateEntry = { ...this.data.entries[key], ...entry, gradeId: key, updatedAt: new Date().toISOString() };
    this.data.entries[key] = merged;
    return merged;
  }
  recordApproval(txId: bigint, hash: string) {
    this.data.approvals[txId.toString()] = hash;
  }
  approvalHash(txId: bigint) {
    return this.data.approvals[txId.toString()];
  }
  async save(): Promise<void> {}
}

export class FileStateStore extends MemoryStateStore {
  private constructor(private readonly path: string) {
    super();
  }

  static async open(path: string): Promise<FileStateStore> {
    const store = new FileStateStore(path);
    try {
      store.data = File.parse(JSON.parse(await readFile(path, "utf8")));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`Corrupt treasury state file ${path}: ${String(e)}`);
    }
    return store;
  }

  override async save(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.data, null, 2));
    await rename(tmp, this.path);
  }
}
