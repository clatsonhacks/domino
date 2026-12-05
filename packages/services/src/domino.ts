import { parseChainSpec, type ChainForecast, type ChainSpec } from "@domino/core";
import {
  BASELINE_AGENT_ID,
  baselineForecast,
  CommitStore,
  gatherEvidence,
  runRound,
  SPECIALISTS,
  type ForecastModel,
  type RoundOptions,
  type RoundResult,
} from "@domino/agents";
import { buildLedger, makeRegister, type AgentMessage, type ChainLedger, type GradeMessage, type PayoutMessage, type TopicRecord } from "@domino/hedera";
import type { Config, Signer } from "./config.js";
import { gradeLedger, gradeMessages, isFinal, postedGrades, splitRewards } from "./grading.js";
import type { HcsWriter, TopicReader } from "./io.js";
import { agentAccounts, buildDirectory, type AgentIdentity } from "./registry.js";
import { dueResolutions, snapshotKalshi, type ResolverDeps } from "./resolution.js";
import type { ChainEntry, DataStore } from "./store.js";

/** Pays graded agents. Implemented by @domino/treasury (Bloxchain governed Account on Base Sepolia). */
export interface PayoutRelay {
  relay(
    grades: { topicId: string; seq: number; grade: GradeMessage; payee: string }[],
  ): Promise<PayoutMessage[]>;
}

export interface DominoDeps extends Omit<ResolverDeps, "store"> {
  config: Config;
  store: DataStore;
  hcs: HcsWriter;
  reader: TopicReader;
  model?: ForecastModel;
  relay?: PayoutRelay;
  log?: (msg: string) => void;
}

export type Phase = "scheduled" | "forecasting" | "sealed" | "resolving" | "final" | "graded";

const nowSec = () => Math.floor(Date.now() / 1000);

/**
 * The Domino operator: everything that moves a chain through its life.
 * Each method is idempotent, so the daemon can call them on every tick.
 */
export class Domino {
  private readonly commits: CommitStore;
  private readonly log: (msg: string) => void;

  constructor(private readonly d: DominoDeps) {
    this.commits = new CommitStore(d.store.commitsDir());
    this.log = d.log ?? (() => {});
  }

  private get registryTopic(): string {
    const t = this.d.config.env.DOMINO_REGISTRY_TOPIC;
    if (!t) throw new Error("set DOMINO_REGISTRY_TOPIC (create one with `domino registry:create`)");
    return t;
  }

  /** Signer for an agent id: specialists from the keys file, the baseline from the operator unless overridden. */
  signerFor(agentId: string): Signer | undefined {
    const k = this.d.config.agents[agentId];
    if (k) return { accountId: k.accountId, privateKey: k.privateKey };
    if (agentId === BASELINE_AGENT_ID) return this.d.config.operator;
    return undefined;
  }

  // ---------------------------------------------------------------- registry

  async createRegistry(): Promise<string> {
    return this.d.hcs.createTopic("domino:agents");
  }

  async directory(): Promise<Map<string, AgentIdentity>> {
    return buildDirectory(await this.d.reader.read(this.registryTopic));
  }

  /** Self-register every configured agent that is not in the directory yet. */
  async registerAgents(): Promise<string[]> {
    const dir = await this.directory();
    const done: string[] = [];
    const entries: [string, AgentMessage][] = Object.entries(this.d.config.agents).map(([agentId, k]) => {
      const profile = SPECIALISTS.find((p) => p.id === agentId);
      return [
        agentId,
        {
          type: "agent",
          agentId,
          accountId: k.accountId,
          payee: k.payee,
          name: k.name ?? profile?.name ?? agentId,
          role: agentId === "critic" ? "critic" : "specialist",
          model: k.model,
        },
      ];
    });
    if (!this.d.config.agents[BASELINE_AGENT_ID]) {
      entries.push([
        BASELINE_AGENT_ID,
        {
          type: "agent",
          agentId: BASELINE_AGENT_ID,
          accountId: this.d.config.operator.accountId,
          payee: "0x0000000000000000000000000000000000000000",
          name: "Baseline",
          role: "baseline",
        },
      ]);
    }
    for (const [agentId, msg] of entries) {
      if (dir.has(agentId)) continue;
      await this.d.hcs.submit(this.signerFor(agentId)!, this.registryTopic, msg);
      done.push(agentId);
      this.log(`registered agent ${agentId} (${msg.accountId})`);
    }
    return done;
  }

  // ------------------------------------------------------------------ chains

  async registerChain(input: unknown): Promise<ChainEntry> {
    const spec = parseChainSpec(input);
    if (await this.d.store.chain(spec.id)) throw new Error(`chain ${spec.id} already registered`);
    if (Date.parse(spec.commitDeadline) <= Date.now()) throw new Error(`commit deadline ${spec.commitDeadline} has passed`);
    const topicId = await this.d.hcs.createTopic(`domino:${spec.id}`);
    const reg = makeRegister(spec);
    const { sequenceNumber } = await this.d.hcs.submit(this.d.config.operator, topicId, reg);
    const entry: ChainEntry = {
      chainId: spec.id,
      topicId,
      specHash: reg.specHash,
      registerSeq: sequenceNumber,
      registeredAt: new Date().toISOString(),
      spec,
    };
    await this.d.store.addChain(entry);
    this.log(`registered chain ${spec.id} on topic ${topicId}`);
    return entry;
  }

  async ledger(chainId: string): Promise<{ entry: ChainEntry; records: TopicRecord[]; ledger: ChainLedger }> {
    const entry = await this.d.store.chain(chainId);
    if (!entry) throw new Error(`unknown chain ${chainId}`);
    const [records, dir] = await Promise.all([this.d.reader.read(entry.topicId), this.directory()]);
    const ledger = buildLedger(records, {
      resolverAccountId: this.d.config.resolver.accountId,
      agentAccounts: agentAccounts(dir),
    });
    return { entry, records, ledger };
  }

  phase(spec: ChainSpec, ledger?: ChainLedger, graded = false, now = Date.now()): Phase {
    if (graded) return "graded";
    if (ledger && isFinal(ledger)) return "final";
    const deadline = Date.parse(spec.commitDeadline);
    if (now >= deadline) return "resolving";
    if (now >= deadline - this.d.config.env.FORECAST_LEAD_MIN * 60_000) return "forecasting";
    return "scheduled";
  }

  // --------------------------------------------------------------- forecast

  /** Run the agents' round, seal every forecast, and commit each from the agent's own account. */
  async forecast(chainId: string, opts: RoundOptions = {}): Promise<RoundResult> {
    if (!this.d.model) throw new Error("no forecast model configured (set ANTHROPIC credentials)");
    const entry = await this.d.store.chain(chainId);
    if (!entry) throw new Error(`unknown chain ${chainId}`);
    if (Date.parse(entry.spec.commitDeadline) <= Date.now()) throw new Error("commit deadline has passed");

    let round = await this.d.store.round(chainId);
    if (!round) {
      const evidence = await gatherEvidence(entry.spec, { pyth: this.d.pyth, kalshi: this.d.kalshi });
      const profiles = SPECIALISTS.filter((p) => this.signerFor(p.id));
      if (profiles.length === 0) throw new Error("no specialist agents have keys configured");
      round = await runRound(entry.spec, evidence, this.d.model, {
        skipResearch: this.d.config.env.DOMINO_SKIP_RESEARCH === "1",
        ...opts,
        profiles,
        onEvent: (e) => this.log(`[${chainId}] ${e.agentId}: ${e.stage}${e.detail ? ` (${e.detail})` : ""}`),
      });
      await this.d.store.saveRound(round);
    }

    const toCommit: ChainForecast[] = [
      round.baseline,
      ...round.agents.filter((a) => a.forecast && !a.abstained).map((a) => a.forecast!),
    ];
    for (const f of toCommit) {
      const signer = this.signerFor(f.agentId);
      if (!signer) continue;
      const sealed = await this.commits.seal(f);
      if (sealed.commitSeq !== undefined) continue;
      const { sequenceNumber } = await this.d.hcs.submit(signer, entry.topicId, sealed.commit);
      await this.commits.save({ ...sealed, commitSeq: sequenceNumber, commitTopic: entry.topicId });
      this.log(`[${chainId}] ${f.agentId} committed at seq ${sequenceNumber}`);
    }
    return round;
  }

  /** Statistical-baseline-only commit (no LLM), e.g. for hourly chains or when no model is configured. */
  async commitBaseline(chainId: string): Promise<void> {
    const entry = await this.d.store.chain(chainId);
    if (!entry) throw new Error(`unknown chain ${chainId}`);
    const evidence = await gatherEvidence(entry.spec, { pyth: this.d.pyth, kalshi: this.d.kalshi });
    const sealed = await this.commits.seal(baselineForecast(entry.spec, evidence));
    if (sealed.commitSeq !== undefined) return;
    const { sequenceNumber } = await this.d.hcs.submit(this.signerFor(BASELINE_AGENT_ID)!, entry.topicId, sealed.commit);
    await this.commits.save({ ...sealed, commitSeq: sequenceNumber, commitTopic: entry.topicId });
  }

  // ----------------------------------------------------------------- reveal

  /** After the deadline, reveal every sealed forecast that is not yet revealed on the topic. */
  async reveal(chainId: string): Promise<string[]> {
    const { entry, ledger } = await this.ledger(chainId);
    if (Date.now() < Date.parse(entry.spec.commitDeadline)) return [];
    const revealed: string[] = [];
    for (const sealed of await this.commits.list(chainId)) {
      const onTopic = ledger.agents.find((a) => a.agentId === sealed.agentId);
      if (!onTopic || onTopic.forecast || sealed.revealSeq !== undefined) continue;
      const signer = this.signerFor(sealed.agentId);
      if (!signer) continue;
      const { sequenceNumber } = await this.d.hcs.submit(signer, entry.topicId, this.commits.reveal(sealed));
      await this.commits.save({ ...sealed, revealSeq: sequenceNumber });
      revealed.push(sealed.agentId);
      this.log(`[${chainId}] ${sealed.agentId} revealed at seq ${sequenceNumber}`);
    }
    return revealed;
  }

  // ---------------------------------------------------------------- resolve

  async resolve(chainId: string, now = nowSec()): Promise<number> {
    const { entry, ledger } = await this.ledger(chainId);
    const deps: ResolverDeps = { pyth: this.d.pyth, kalshi: this.d.kalshi, bls: this.d.bls, store: this.d.store };
    await snapshotKalshi(entry.spec, deps, now);
    const seen = new Set([...Object.keys(ledger.outcomes), ...ledger.unresolved.map((u) => u.nodeId)]);
    const msgs = await dueResolutions(entry.spec, seen, deps, now);
    for (const m of msgs) {
      const { sequenceNumber } = await this.d.hcs.submit(this.d.config.resolver, entry.topicId, m);
      this.log(`[${chainId}] ${m.nodeId}: ${m.resolution.status} at seq ${sequenceNumber}`);
    }
    return msgs.length;
  }

  // ------------------------------------------------------------------ grade

  /** Once every node is final, post one grade per committed agent (idempotent). */
  async grade(chainId: string): Promise<GradeMessage[]> {
    const { entry, records, ledger } = await this.ledger(chainId);
    if (!isFinal(ledger)) return [];
    const already = new Set(postedGrades(records, this.d.config.grader.accountId).map((g) => g.grade.agentId));
    const { grades } = gradeLedger(ledger, BASELINE_AGENT_ID);
    const rewards = splitRewards(grades, BigInt(this.d.config.env.CHAIN_REWARD_UNITS));
    const msgs = gradeMessages(ledger, grades, rewards).filter((g) => !already.has(g.agentId));
    for (const g of msgs) {
      const { sequenceNumber } = await this.d.hcs.submit(this.d.config.grader, entry.topicId, g);
      this.log(`[${chainId}] graded ${g.agentId}: skill ${g.links.reduce((s, l) => s + l.skill, 0).toFixed(3)}, reward ${g.rewardUnits} at seq ${sequenceNumber}`);
    }
    return msgs;
  }

  // ------------------------------------------------------------------ relay

  /** Send positive-reward grades to the treasury and echo its status back to HCS. */
  async relay(chainId: string): Promise<PayoutMessage[]> {
    if (!this.d.relay) return [];
    const { entry, records } = await this.ledger(chainId);
    const dir = await this.directory();
    const echoed = new Set(
      records
        .filter((r) => r.message.type === "payout" && r.payerAccountId === this.d.config.grader.accountId)
        .map((r) => `${(r.message as PayoutMessage).gradeSeq}:${(r.message as PayoutMessage).status}`),
    );
    const grades = postedGrades(records, this.d.config.grader.accountId)
      .filter((g) => BigInt(g.grade.rewardUnits) > 0n && dir.get(g.grade.agentId))
      .map((g) => ({ topicId: entry.topicId, seq: g.seq, grade: g.grade, payee: dir.get(g.grade.agentId)!.payee }));
    if (grades.length === 0) return [];
    const statuses = await this.d.relay.relay(grades);
    const fresh = statuses.filter((p) => !echoed.has(`${p.gradeSeq}:${p.status}`));
    for (const p of fresh) {
      await this.d.hcs.submit(this.d.config.grader, entry.topicId, p);
      this.log(`[${chainId}] payout ${p.agentId} grade #${p.gradeSeq}: ${p.status}${p.evmTxHash ? ` ${p.evmTxHash}` : ""}`);
    }
    return fresh;
  }

  // ------------------------------------------------------------------- tick

  /** One scheduler pass over every chain. Errors in one chain never stop the others. */
  async tick(): Promise<void> {
    for (const entry of await this.d.store.chains()) {
      const id = entry.chainId;
      try {
        const deadline = Date.parse(entry.spec.commitDeadline);
        const lead = this.d.config.env.FORECAST_LEAD_MIN * 60_000;
        if (Date.now() < deadline) {
          if (Date.now() >= deadline - lead) {
            if (this.d.model) await this.forecast(id);
            else await this.commitBaseline(id);
          }
          continue;
        }
        await this.reveal(id);
        await this.resolve(id);
        await this.grade(id);
        await this.relay(id);
      } catch (e) {
        this.log(`[${id}] tick error: ${(e as Error).message}`);
      }
    }
  }
}
