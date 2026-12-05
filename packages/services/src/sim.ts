import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseChainSpec, PYTH_FEEDS, type ChainSpec } from "@domino/core";
import { BlsClient, KalshiClient, PythClient } from "@domino/oracle";
import { createSimTrader, type Runner } from "@domino/trader";
import { createApi } from "./api.js";
import type { Config } from "./config.js";
import { Domino } from "./domino.js";
import { MemoryHcs } from "./memory.js";
import { SimForecastModel, SimTreasury } from "./simagents.js";
import { simHermesFetch, simPrice, SIM_FEEDS } from "./simmarket.js";
import { DataStore } from "./store.js";

/**
 * Local simulation network: the real operator pipeline (agents round, commit-reveal, resolver,
 * grader, relay, read model, API) running on an in-memory HCS and a synthetic market with
 * fast 2-minute windows. Everything it serves is flagged as simulated; nothing touches a chain.
 */

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** Four-link macro chain with short windows: US2Y up -> DXY up -> BTC down -> HBAR down. */
export function simMacroChain(startMs: number, windowMin = 2): ChainSpec {
  const w = windowMin * MIN;
  const stamp = iso(startMs).slice(0, 16).replace(/[-T:]/g, "");
  const node = (
    id: string,
    label: string,
    parent: string | null,
    linkType: string,
    feed: keyof typeof PYTH_FEEDS,
    direction: "up" | "down",
    threshold: { unit: "pct" | "abs"; value: number },
    i: number,
  ) => ({
    id,
    label,
    parent,
    linkType,
    source: { kind: "pyth_move", feedId: PYTH_FEEDS[feed], symbol: feed, direction, threshold },
    window: { start: iso(startMs + i * w), end: iso(startMs + (i + 1) * w) },
  });
  return parseChainSpec({
    id: `sim-macro-${stamp}`,
    title: "SIM · Rates shock → dollar → BTC → HBAR",
    commitDeadline: iso(startMs),
    nodes: [
      node("us2y_up", "US 2Y yield up ≥ 1bp", null, "root:us2y", "InterestRate.US2Y", "up", { unit: "abs", value: 0.01 }, 0),
      node("dxy_up", "Dollar index up ≥ 0.03%", "us2y_up", "us2y->dxy", "FX.USDXY", "up", { unit: "pct", value: 0.03 }, 1),
      node("btc_down", "BTC down ≥ 0.1%", "dxy_up", "dxy->btc", "Crypto.BTC/USD", "down", { unit: "pct", value: 0.1 }, 2),
      node("hbar_down", "HBAR down ≥ 0.2%", "btc_down", "btc->hbar", "Crypto.HBAR/USD", "down", { unit: "pct", value: 0.2 }, 3),
    ],
  });
}

const KEY = "11".repeat(32);
const acct = (n: number) => `0.0.${n}`;
const payee = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

export interface SimOptions {
  port?: number;
  /** Minutes between chain starts. */
  everyMin?: number;
  /** Chains to play through instantly at startup so the dashboard has history. */
  backfill?: number;
  log?: (m: string) => void;
}

export async function runSim(opts: SimOptions = {}) {
  const log = opts.log ?? ((m: string) => console.log(`[sim] ${m}`));
  const every = (opts.everyMin ?? 4) * MIN;
  const hcs = new MemoryHcs();
  const store = new DataStore(await mkdtemp(join(tmpdir(), "domino-sim-")));
  const registry = await hcs.createTopic();
  const config: Config = {
    env: {
      HEDERA_NETWORK: "testnet",
      HEDERA_MIRROR_URL: "https://testnet.mirrornode.hedera.com",
      HEDERA_OPERATOR_ID: acct(1001),
      HEDERA_OPERATOR_KEY: KEY,
      DOMINO_REGISTRY_TOPIC: registry,
      DOMINO_DATA_DIR: store.dir,
      DOMINO_AGENT_KEYS: "",
      PYTH_HERMES_URL: "https://sim.local",
      KALSHI_API_URL: "https://sim.local",
      CHAIN_REWARD_UNITS: "20000000",
      FORECAST_LEAD_MIN: 3,
      DOMINO_SKIP_RESEARCH: "1",
      API_PORT: opts.port ?? 8787,
    },
    operator: { accountId: acct(1001), privateKey: KEY },
    resolver: { accountId: acct(1002), privateKey: KEY },
    grader: { accountId: acct(1003), privateKey: KEY },
    trader: { accountId: acct(3001), privateKey: KEY },
    agents: {
      "policy-hawk": { accountId: acct(2001), privateKey: KEY, payee: payee(0xa1), name: "Policy" },
      "rates-desk": { accountId: acct(2002), privateKey: KEY, payee: payee(0xa2), name: "Rates" },
      "fx-macro": { accountId: acct(2003), privateKey: KEY, payee: payee(0xa3), name: "FX" },
      "crypto-flow": { accountId: acct(2004), privateKey: KEY, payee: payee(0xa4), name: "Crypto" },
    },
  };
  const fetch = simHermesFetch();
  const treasury = new SimTreasury();
  const domino = new Domino({
    config,
    store,
    hcs,
    reader: hcs,
    pyth: new PythClient({ baseUrl: "https://sim.local", fetch }),
    kalshi: new KalshiClient({ baseUrl: "https://sim.local", fetch }),
    bls: new BlsClient({ baseUrl: "https://sim.local", fetch }),
    model: new SimForecastModel(),
    relay: treasury,
    log,
  });
  await domino.registerAgents();

  // Trading agent: the real policy and Agent Kit guard pipeline in dry-run (paper) mode, one
  // runner per chain, posting real TradeMessages to the chain's topic from the trader account.
  const traders = new Map<string, Runner>();
  const traderFor = async (chainId: string): Promise<Runner | undefined> => {
    const existing = traders.get(chainId);
    if (existing) return existing;
    const entry = await store.chain(chainId);
    if (!entry) return undefined;
    const runner = createSimTrader({
      chainId,
      topicId: entry.topicId,
      readRecords: (t) => hcs.read(t),
      loadRound: () => store.round(chainId),
      submit: (t, m) => hcs.submit(config.trader!, t, m),
      resolverAccountId: config.resolver.accountId,
      traderAccountId: config.trader!.accountId,
      hbarUsd: () => simPrice(SIM_FEEDS.hbar, Date.now() / 1000),
      now: () => new Date(Date.now()),
      // 2-minute windows: allow entries up to 20s before a window opens.
      limits: { minTimeBeforeWindowSec: 20, unresolvedGraceSec: 90, minEdge: 0.02 },
    });
    traders.set(chainId, runner);
    return runner;
  };
  const tradeTick = async (chainId: string) => {
    try {
      await (await traderFor(chainId))?.tick();
    } catch (e) {
      log(`[${chainId}] trader: ${(e as Error).message}`);
    }
  };

  // Backfill: replay recent chains on a shifted clock so history exists from the first page load.
  const realNow = Date.now;
  const backfill = opts.backfill ?? 6;
  const firstStart = Math.floor(realNow() / every) * every - (backfill + 2) * every;
  for (let i = 0; i < backfill; i++) {
    const start = firstStart + i * every;
    const spec = simMacroChain(start);
    let t = start - 5 * MIN;
    Date.now = () => t;
    try {
      await domino.registerChain(spec);
      t = start - 2 * MIN;
      await domino.forecast(spec.id);
      t = start + 10_000;
      await tradeTick(spec.id);
      for (const n of spec.nodes) {
        t = Date.parse(n.window.end) + 45_000;
        await domino.reveal(spec.id);
        await domino.resolve(spec.id, Math.floor(t / 1000));
        await tradeTick(spec.id);
      }
      await domino.grade(spec.id);
      t += 60_000;
      await domino.relay(spec.id);
      t += 4 * MIN; // past the sim timelock
      await domino.relay(spec.id);
    } finally {
      Date.now = realNow;
    }
  }
  log(`backfilled ${backfill} chains`);

  const payees = async () =>
    [...(await domino.directory()).values()].filter((a) => a.role === "specialist").map((a) => ({ address: a.payee, agentId: a.agentId }));
  const server = createApi({
    domino,
    store,
    resolverAccountId: config.resolver.accountId,
    graderAccountId: config.grader.accountId,
    registryTopic: registry,
    network: "sim",
    treasury: async () => treasury.status(await payees()),
    log,
  });
  server.listen(config.env.API_PORT, () => log(`API on http://localhost:${config.env.API_PORT}/api/chains (SIMULATION)`));

  const ensureUpcoming = async () => {
    const next = Math.ceil(Date.now() / every) * every;
    for (const start of [next, next + every]) {
      const spec = simMacroChain(start);
      if (await store.chain(spec.id)) continue;
      if (start - Date.now() > 6 * MIN) continue;
      await domino.registerChain(spec).catch((e: Error) => log(`register ${spec.id}: ${e.message}`));
    }
  };
  const loop = async () => {
    try {
      await ensureUpcoming();
      await domino.tick();
      // Trade on chains past their deadline whose last window has not long closed.
      for (const e of await store.chains()) {
        const lastEnd = Math.max(...e.spec.nodes.map((n) => Date.parse(n.window.end)));
        if (Date.now() >= Date.parse(e.spec.commitDeadline) && Date.now() < lastEnd + 2 * MIN) await tradeTick(e.chainId);
      }
    } catch (e) {
      log(`loop error: ${(e as Error).message}`);
    }
  };
  await loop();
  const timer = setInterval(loop, 10_000);
  return {
    server,
    domino,
    stop: () => {
      clearInterval(timer);
      server.close();
    },
  };
}
