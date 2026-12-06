import { draftChain, type ChainDraft, type TargetEvent } from "@domino/agents";
import { parseChainSpec, type ChainSpec } from "@domino/core";
import { isHedera, loadDeployments, MarketsClient, network as networkInfo, nodeOrder, toUnits, type MarketsDeployment, type MarketsNetwork, type MarketView } from "@domino/markets";
import type { PriceSource } from "@domino/oracle";
import type { Address, Hex } from "viem";
import type { Domino } from "./domino.js";
import { relayMarkets, type MarketRelayResult } from "./marketrelay.js";
import type { ChainEntry, DataStore } from "./store.js";
import { categoryOf, type Category } from "./category.js";

export interface MarketRequest {
  network: MarketsNetwork;
  /** Liquidity parameter in USDC (whole units); the deposit is about b x ln(1 / rarest path). */
  b: number;
  feeBps: number;
  requestedAt: string;
  address?: string;
  createdAt?: string;
  lastError?: string;
  /** What the market's opening prices came from. */
  openedFrom?: "consensus" | "baseline";
  /** Markets this chain had before a reopen (cancelled; their traders get their spend back). */
  previous?: string[];
}

export interface MarketListing {
  network: MarketsNetwork;
  /** What the market pays in: USDC (Circle) or tUSDC (Domino's test dollar). */
  currency?: string;
  address: Address;
  url: string;
  view: MarketView;
  chain?: { chainId: string; title: string; topicId: string; category?: Category; nodes: { id: string; label: string }[] };
}

export interface MarketOps {
  /** Report HCS resolutions to every market (resolver key). */
  relay(): Promise<MarketRelayResult>;
  /** Create the markets requested for chains whose agents' round now exists. */
  createPending(): Promise<number>;
  /** Propose the chain behind a target event. */
  draft(target: TargetEvent): Promise<ChainDraft>;
  /** Register the chain on HCS and request a market; the daemon creates it after the agents forecast. */
  launch(spec: unknown, opts?: { b?: number; network?: MarketsNetwork; feeBps?: number }): Promise<ChainEntry & { market?: MarketRequest }>;
  list(): Promise<MarketListing[]>;
}

const hex = (k?: string): Hex | undefined => (k && /^(0x)?[0-9a-fA-F]{64}$/.test(k) ? (`0x${k.replace(/^0x/, "")}` as Hex) : undefined);

/** The account that creates (and funds) markets on each network. */
function creatorKey(network: MarketsNetwork): Hex | undefined {
  if (process.env.MARKETS_KEY) return hex(process.env.MARKETS_KEY);
  return isHedera(network) ? hex(process.env.HEDERA_OPERATOR_KEY) : hex(process.env.OWNER_PRIVATE_KEY);
}

export async function createMarketOps(deps: {
  store: DataStore;
  domino: Domino;
  pyth: PriceSource;
  log?: (m: string) => void;
}): Promise<MarketOps | undefined> {
  const log = deps.log ?? (() => {});
  const deployments = await loadDeployments();
  if (deployments.length === 0) return undefined;
  const byNet = new Map<MarketsNetwork, MarketsDeployment>(deployments.map((d) => [d.key ?? "base-sepolia", d]));
  const resolverKey = hex(process.env.MARKET_RESOLVER_KEY);
  const resolverAddress = process.env.MARKET_RESOLVER_ADDRESS as Address | undefined;

  const client = (network: MarketsNetwork, key?: Hex) => {
    const dep = byNet.get(network);
    if (!dep) throw new Error(`no market deployment on ${network}`);
    return new MarketsClient({ network, factory: dep.factory, collateral: dep.collateral, privateKey: key });
  };
  const LIST_TTL_MS = 5_000;
  let listCache: { at: number; p: Promise<MarketListing[]> } | null = null;
  const chainSource = {
    async chain(chainId: string) {
      if (!(await deps.store.chain(chainId))) return undefined;
      const { entry, ledger } = await deps.domino.ledger(chainId);
      return { spec: entry.spec, ledger };
    },
  };

  return {
    async relay() {
      const total: MarketRelayResult = { resolved: 0, cancelled: 0, skipped: 0, errors: 0 };
      if (!resolverKey) return total;
      for (const network of byNet.keys()) {
        const r = await relayMarkets(client(network, resolverKey), chainSource, (m) => log(`[${network}] ${m}`));
        for (const k of Object.keys(total) as (keyof MarketRelayResult)[]) total[k] += r[k];
      }
      return total;
    },

    async createPending() {
      let created = 0;
      for (const entry of (await deps.store.chains()) as (ChainEntry & { market?: MarketRequest })[]) {
        const req = entry.market;
        if (!req) continue;
        if (req.address) {
          // MARKETS_REOPEN=chainId,...: a market that opened from the baseline before the agents
          // finished is cancelled (traders are refunded) and reopened from their consensus.
          const reopen = (process.env.MARKETS_REOPEN ?? "").split(",").map((x) => x.trim());
          if (!reopen.includes(entry.chainId) || req.openedFrom === "consensus" || !resolverKey) continue;
          if (Date.now() >= Date.parse(entry.spec.commitDeadline)) continue;
          const r0 = await deps.store.round(entry.chainId);
          if (!r0?.consensus) continue;
          try {
            await client(req.network, resolverKey).cancel(req.address as Address);
            log(`[${entry.chainId}] cancelled ${req.address} (opened from the baseline) to reopen from the agents' consensus`);
          } catch (e) {
            const msg = (e as Error).message.split("\n")[0]!;
            if (!/WrongStatus/i.test(msg)) {
              req.lastError = `cancel: ${msg}`;
              await deps.store.updateChain(entry);
              continue;
            }
          }
          req.previous = [...(req.previous ?? []), req.address];
          delete req.address;
          await deps.store.updateChain(entry);
        }
        if (Date.now() >= Date.parse(entry.spec.commitDeadline)) continue; // too late to open fairly
        const round = await deps.store.round(entry.chainId);
        const forecast = round?.consensus ?? round?.baseline;
        if (!forecast) continue; // the agents have not forecast yet
        const key = creatorKey(req.network);
        if (!key || !resolverAddress) {
          req.lastError = "no creator key or MARKET_RESOLVER_ADDRESS";
          await deps.store.updateChain(entry);
          continue;
        }
        try {
          const c = client(req.network, key);
          const r = await c.create({
            spec: entry.spec,
            forecast,
            b: toUnits(req.b),
            resolver: resolverAddress,
            feeRecipient: (process.env.MARKETS_FEE_RECIPIENT as Address | undefined) ?? c.account!.address,
            feeBps: req.feeBps,
          });
          req.address = r.market;
          req.createdAt = new Date().toISOString();
          req.openedFrom = round?.consensus ? "consensus" : "baseline";
          delete req.lastError;
          created++;
          log(`[${entry.chainId}] market opened on ${req.network} at ${r.market} from the ${round?.consensus ? "agents' consensus" : "baseline"}`);
        } catch (e) {
          req.lastError = (e as Error).message.split("\n")[0];
          log(`[${entry.chainId}] market create failed: ${req.lastError}`);
        }
        await deps.store.updateChain(entry);
      }
      return created;
    },

    draft(target) {
      return draftChain(target, { pyth: deps.pyth });
    },

    async launch(input, opts = {}) {
      const spec: ChainSpec = parseChainSpec(input);
      nodeOrder(spec); // at most 6 events
      const network = opts.network ?? "hedera-testnet";
      if (!byNet.has(network)) throw new Error(`no market deployment on ${network}`);
      const entry = (await deps.store.chain(spec.id)) ?? (await deps.domino.registerChain(spec));
      const withMarket = entry as ChainEntry & { market?: MarketRequest };
      if (!withMarket.market) {
        withMarket.market = { network, b: opts.b ?? 10, feeBps: opts.feeBps ?? 100, requestedAt: new Date().toISOString() };
        await deps.store.updateChain(withMarket);
      }
      return withMarket;
    },

    /**
     * Every market with its on-chain view. Concurrent callers share one read and the result is
     * reused for a few seconds: the public RPC throttles bursts, and a page asks several times.
     */
    list() {
      const now = Date.now();
      if (listCache && now - listCache.at < LIST_TTL_MS) return listCache.p;
      const p = readAll().catch((e) => {
        listCache = null;
        throw e;
      });
      listCache = { at: now, p };
      return p;
    },
  };

  async function readAll(): Promise<MarketListing[]> {
    {
      const chains = await deps.store.chains();
      const out: MarketListing[] = [];
      for (const network of byNet.keys()) {
        const c = client(network);
        for (const address of await c.list()) {
          try {
            const view = await c.view(address);
            const entry = chains.find((e) => e.chainId === view.chainId);
            out.push({
              network,
              currency: byNet.get(network)?.collateralSymbol,
              address,
              url: networkInfo(network).address(address),
              view,
              chain: entry
                ? { chainId: entry.chainId, title: entry.spec.title, topicId: entry.topicId, category: categoryOf(entry.spec), nodes: nodeOrder(entry.spec).map((n) => ({ id: n.id, label: n.label })) }
                : undefined,
            });
          } catch (e) {
            log(`[${network}] market ${address}: ${(e as Error).message.split("\n")[0]}`);
          }
        }
      }
      return out;
    }
  }
}
