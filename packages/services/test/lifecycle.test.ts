import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hourlyCryptoChain, PYTH_FEEDS } from "@domino/core";
import { ModelRefusalError, type Critique, type ForecastDraft, type ForecastModel } from "@domino/agents";
import { BlsClient, KalshiClient, PythClient, type FetchLike } from "@domino/oracle";
import { assemble, encodeMessage, type DominoMessage, type PayoutMessage, type TopicRecord } from "@domino/hedera";
import {
  agentSummaries,
  chainView,
  createApi,
  DataStore,
  Domino,
  splitRewards,
  type Config,
  type HcsWriter,
  type PayoutRelay,
  type Signer,
  type TopicReader,
} from "../src/index.js";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 20, 12); // chain start (= commit deadline)
const BTC = PYTH_FEEDS["Crypto.BTC/USD"].slice(2);
const HBAR = PYTH_FEEDS["Crypto.HBAR/USD"].slice(2);

/** In-memory HCS: records get consensus timestamps from the (fake) clock. */
class FakeHcs implements HcsWriter, TopicReader {
  topics = new Map<string, { raw: Parameters<typeof assemble>[0] }>();
  private n = 0;
  async createTopic() {
    const id = `0.0.${9000 + this.topics.size}`;
    this.topics.set(id, { raw: [] });
    return id;
  }
  async submit(as: Signer, topicId: string, msg: DominoMessage) {
    const t = this.topics.get(topicId)!;
    const seq = t.raw.length + 1;
    const ms = Date.now();
    t.raw.push({
      consensus_timestamp: `${Math.floor(ms / 1000)}.${String((ms % 1000) * 1e6 + ++this.n).padStart(9, "0")}`,
      sequence_number: seq,
      payer_account_id: as.accountId,
      message: Buffer.from(encodeMessage(msg)).toString("base64"),
    });
    return { sequenceNumber: seq };
  }
  async read(topicId: string): Promise<TopicRecord[]> {
    return assemble(this.topics.get(topicId)!.raw);
  }
}

/**
 * Fake Hermes. BTC rises 1% between T0 and T0+30m (root happens); HBAR rises 2% in the next
 * 30 minutes (child happens). Before T0 prices wobble so history has some variety.
 */
function fakeHermes(): FetchLike {
  const price = (feed: string, t: number) => {
    const s = t * 1000;
    const wobble = 1 + 0.004 * Math.sin(t / 1800);
    if (feed === BTC) return s >= T0 + 30 * 60_000 ? 101_000 : s >= T0 ? 100_000 : 100_000 * wobble;
    return s >= T0 + HOUR ? 0.102 : s >= T0 + 30 * 60_000 ? 0.1 : 0.1 * wobble;
  };
  return async (url: string) => {
    const m = /\/v2\/updates\/price\/(latest|\d+)\?(.*)$/.exec(url)!;
    const t = m[1] === "latest" ? Math.floor(Date.now() / 1000) : Number(m[1]);
    const ids = [...m[2]!.matchAll(/ids\[\]=([0-9a-f]+)/g)].map((x) => x[1]!);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        binary: { encoding: "hex", data: [`ab${t}`] },
        parsed: ids.map((id) => ({
          id,
          price: { price: String(Math.round(price(id, t) * 1e8)), conf: "1000", expo: -8, publish_time: t },
        })),
      }),
    };
  };
}

const draft = (p: number, pgp: number, pgnp: number): ForecastDraft => ({
  root: { p, reasoning: "r" },
  links: [{ nodeId: "hbar_up", pGivenParent: pgp, pGivenNotParent: pgnp, reasoning: "l" }],
  summary: "s",
  confidence: "medium",
});

class FakeModel implements ForecastModel {
  async research() {
    return { text: "", sources: [] };
  }
  async draft(profile: { id: string }) {
    if (profile.id === "crypto-flow") return draft(0.7, 0.8, 0.2); // right on both links
    if (profile.id === "rates-desk") return draft(0.2, 0.3, 0.5); // wrong on both
    throw new ModelRefusalError(profile.id, null);
  }
  async critique(): Promise<Critique> {
    return { reviews: [], overall: "ok" };
  }
}

const acct = (n: number) => `0.0.${n}`;
const KEY = "a".repeat(64);
const config: Config = {
  env: {
    HEDERA_NETWORK: "testnet",
    HEDERA_MIRROR_URL: "https://testnet.mirrornode.hedera.com",
    HEDERA_OPERATOR_ID: acct(1),
    HEDERA_OPERATOR_KEY: KEY,
    DOMINO_REGISTRY_TOPIC: "",
    DOMINO_DATA_DIR: "",
    DOMINO_AGENT_KEYS: "",
    PYTH_HERMES_URL: "https://hermes.pyth.network",
    KALSHI_API_URL: "https://api.elections.kalshi.com/trade-api/v2",
    CHAIN_REWARD_UNITS: "20000000",
    FORECAST_LEAD_MIN: 60,
    DOMINO_SKIP_RESEARCH: "1",
    API_PORT: 0,
  },
  operator: { accountId: acct(1), privateKey: KEY },
  resolver: { accountId: acct(2), privateKey: KEY },
  grader: { accountId: acct(3), privateKey: KEY },
  agents: {
    "crypto-flow": { accountId: acct(11), privateKey: KEY, payee: "0x" + "1".repeat(40) },
    "rates-desk": { accountId: acct(12), privateKey: KEY, payee: "0x" + "2".repeat(40) },
    "policy-hawk": { accountId: acct(13), privateKey: KEY, payee: "0x" + "3".repeat(40) },
  },
};

describe("operator lifecycle", () => {
  let hcs: FakeHcs;
  let domino: Domino;
  let store: DataStore;
  const relayed: unknown[] = [];

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0 - 2 * HOUR);
    hcs = new FakeHcs();
    store = new DataStore(await mkdtemp(join(tmpdir(), "domino-svc-")));
    const fetch = fakeHermes();
    const relay: PayoutRelay = {
      async relay(grades) {
        relayed.push(...grades);
        return grades.map(
          (g): PayoutMessage => ({
            type: "payout",
            chainId: g.grade.chainId,
            agentId: g.grade.agentId,
            gradeSeq: g.seq,
            status: "requested",
            amountUnits: g.grade.rewardUnits,
            evmTxHash: "0x" + "f".repeat(64),
          }),
        );
      },
    };
    const registry = await hcs.createTopic();
    domino = new Domino({
      config: { ...config, env: { ...config.env, DOMINO_REGISTRY_TOPIC: registry } },
      store,
      hcs,
      reader: hcs,
      pyth: new PythClient({ fetch }),
      kalshi: new KalshiClient({ fetch }),
      bls: new BlsClient({ fetch }),
      model: new FakeModel(),
      relay,
    });
  });
  afterEach(() => vi.useRealTimers());

  it("runs a chain from registration to payout and serves it", async () => {
    // Agents self-register (plus the baseline on the operator account); idempotent.
    expect((await domino.registerAgents()).sort()).toEqual(["baseline", "crypto-flow", "policy-hawk", "rates-desk"]);
    expect(await domino.registerAgents()).toEqual([]);

    const spec = hourlyCryptoChain(T0);
    const entry = await domino.registerChain(spec);
    await expect(domino.registerChain(spec)).rejects.toThrow(/already registered/);

    // Forecast round: policy-hawk is declined by the model and abstains; others commit.
    vi.setSystemTime(T0 - 30 * 60_000);
    const round = await domino.forecast(spec.id);
    expect(round.agents.find((a) => a.agentId === "policy-hawk")!.abstained).toBeTruthy();
    await domino.forecast(spec.id); // idempotent: no duplicate commits
    let { ledger } = await domino.ledger(spec.id);
    expect(ledger.agents.map((a) => a.agentId).sort()).toEqual(["baseline", "crypto-flow", "rates-desk"]);
    expect(ledger.rejected).toEqual([]);

    // Before the deadline: nothing is revealed and the desk's consensus is hidden.
    expect(await domino.reveal(spec.id)).toEqual([]);
    let view = await viewOf();
    expect(view.phase).toBe("open");
    expect(view.consensus).toBeUndefined();
    expect(view.round).toBeUndefined();

    // After the deadline: reveals.
    vi.setSystemTime(T0 + 60_000);
    expect((await domino.reveal(spec.id)).sort()).toEqual(["baseline", "crypto-flow", "rates-desk"]);
    expect(await domino.reveal(spec.id)).toEqual([]);

    // Root resolves after its window; the child is not due yet. Intermediate grading works.
    vi.setSystemTime(T0 + 31 * 60_000);
    expect(await domino.resolve(spec.id)).toBe(1);
    expect(await domino.resolve(spec.id)).toBe(0);
    view = await viewOf();
    expect(view.phase).toBe("resolving");
    expect(view.nodes.find((n) => n.id === "btc_up")!.outcome).toBe(true);
    const cryptoMid = view.agents.find((a) => a.agentId === "crypto-flow")!;
    expect(cryptoMid.links).toHaveLength(1);
    expect(cryptoMid.totalSkill).toBeGreaterThan(0);
    // After the root resolves, the consensus frame for hbar_up becomes the pooled P(child | parent).
    expect(view.consensus!.frames).toHaveLength(2);
    expect(view.consensus!.frames[1]!.probabilities.btc_up).toBe(1);
    expect(await domino.grade(spec.id)).toEqual([]); // not final yet

    // Child resolves; chain is final; grades and rewards are posted once.
    vi.setSystemTime(T0 + 61 * 60_000);
    expect(await domino.resolve(spec.id)).toBe(1);
    ({ ledger } = await domino.ledger(spec.id));
    expect(ledger.outcomes).toEqual({ btc_up: true, hbar_up: true });
    const grades = await domino.grade(spec.id);
    expect(grades.map((g) => g.agentId).sort()).toEqual(["crypto-flow", "rates-desk"]);
    expect(await domino.grade(spec.id)).toEqual([]);
    const good = grades.find((g) => g.agentId === "crypto-flow")!;
    const bad = grades.find((g) => g.agentId === "rates-desk")!;
    // Skill is relative to the baseline: history says BTC almost never moves 0.4% in 30 min, so even
    // rates-desk's 0.2 beat it on the root. crypto-flow beat it on both links and earns more.
    const goodSkill = good.links.reduce((s, l) => s + l.skill, 0);
    const badSkill = bad.links.reduce((s, l) => s + l.skill, 0);
    expect(goodSkill).toBeGreaterThan(badSkill);
    expect(BigInt(good.rewardUnits)).toBeGreaterThan(BigInt(bad.rewardUnits));
    expect(BigInt(good.rewardUnits) + BigInt(bad.rewardUnits)).toBeLessThanOrEqual(20_000_000n);

    // Relay sends only positive rewards to the treasury and echoes statuses to HCS once.
    const payouts = await domino.relay(spec.id);
    const paidCount = grades.filter((g) => BigInt(g.rewardUnits) > 0n).length;
    expect(payouts).toHaveLength(paidCount);
    expect(relayed).toHaveLength(paidCount);
    expect(await domino.relay(spec.id)).toEqual([]);

    view = await viewOf();
    expect(view.phase).toBe("graded");
    expect(view.consensus!.source).toBe("revealed");
    expect(view.round).toBeDefined();
    expect(view.agents.find((a) => a.agentId === "crypto-flow")!.payouts).toHaveLength(1);
    expect(view.timeline.map((t) => t.type)).toContain("payout");

    const dir = await domino.directory();
    const summaries = agentSummaries([view], dir);
    expect(summaries[0]!.agentId).toBe("crypto-flow");
    expect(summaries[0]!.earnedUnits).toBe(good.rewardUnits);
    expect(summaries[0]!.byLinkType["btc->hbar"]!.n).toBe(1);
    expect(summaries[0]!.calibration.length).toBeGreaterThan(0);

    // HTTP API
    const server = createApi({
      domino,
      store,
      resolverAccountId: config.resolver.accountId,
      graderAccountId: config.grader.accountId,
      network: "testnet",
    }).listen(0);
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      vi.useRealTimers();
      const chains = (await (await fetch(`${base}/api/chains`)).json()) as { chainId: string; phase: string }[];
      expect(chains).toEqual([expect.objectContaining({ chainId: spec.id, phase: "graded" })]);
      const one = (await (await fetch(`${base}/api/chains/${spec.id}`)).json()) as { topicId: string };
      expect(one.topicId).toBe(entry.topicId);
      const agents = (await (await fetch(`${base}/api/agents/crypto-flow`)).json()) as { chains: unknown[] };
      expect(agents.chains).toHaveLength(1);
      expect((await fetch(`${base}/api/chains/nope`)).status).toBe(404);
      const tl = (await (await fetch(`${base}/api/chains/${spec.id}/timeline?after=5`)).json()) as { seq: number }[];
      expect(tl.every((t) => t.seq > 5)).toBe(true);
    } finally {
      server.close();
    }

    async function viewOf() {
      const { records, ledger: l } = await domino.ledger(spec.id);
      return chainView({
        entry,
        records,
        ledger: l,
        directory: await domino.directory(),
        round: await store.round(spec.id),
        resolverAccountId: config.resolver.accountId,
        graderAccountId: config.grader.accountId,
      });
    }
  });

  it("rejects impersonated registrations and late chain registration", async () => {
    await domino.registerAgents();
    const dir = await domino.directory();
    expect(dir.get("crypto-flow")!.accountId).toBe(acct(11));
    vi.setSystemTime(T0 + 1);
    await expect(domino.registerChain(hourlyCryptoChain(T0))).rejects.toThrow(/deadline/);
  });
});

describe("rewards", () => {
  it("splits in proportion to positive skill, never to unrevealed agents", () => {
    const g = (agentId: string, totalSkill: number, revealed = true) =>
      ({ agentId, totalSkill, revealed, links: [], score: { agentId, chainId: "c", total: 0, links: [] } });
    const r = splitRewards([g("a", 0.3), g("b", 0.1), g("c", -1), g("d", 5, false)], 1_000_000n);
    expect(r.get("a")).toBe(750_000n);
    expect(r.get("b")).toBe(250_000n);
    expect(r.get("c")).toBe(0n);
    expect(r.get("d")).toBe(0n);
    expect(splitRewards([g("a", -1)], 100n).get("a")).toBe(0n);
  });
});
