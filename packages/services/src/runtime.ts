import { ClaudeForecastModel, GroqForecastModel, type ForecastModel } from "@domino/agents";
import { BlsClient, KalshiClient, PythClient, PythMcpClient, type PriceSource } from "@domino/oracle";
import { loadDeployments, MarketsClient } from "@domino/markets";
import { openTreasury } from "@domino/treasury";
import { loadConfig, type Config } from "./config.js";
import { Domino, type PayoutRelay } from "./domino.js";
import { HederaWriter, MirrorReader } from "./io.js";
import { relayMarkets, type MarketRelayResult } from "./marketrelay.js";
import { DataStore } from "./store.js";
import type { TreasuryStatusResponse } from "./treasury-contract.js";

export interface Runtime {
  config: Config;
  store: DataStore;
  domino: Domino;
  writer: HederaWriter;
  pyth: PriceSource;
  /** Present when MARKET_RESOLVER_KEY is set and the markets are deployed: reports HCS resolutions to market contracts. */
  markets?: { relay(): Promise<MarketRelayResult> };
  /** Present when BLOX_ACCOUNT_ADDRESS and PAYOUT_VAULT_ADDRESS are set. */
  treasury?: {
    status(): Promise<TreasuryStatusResponse>;
    /** Approve payouts whose timelock elapsed (approver key). */
    approveReady(): Promise<unknown>;
  };
}

/**
 * Wire the real dependencies from the environment. The forecast model is enabled when
 * Anthropic credentials are available (API key, auth token, or an `ant auth login` profile);
 * pass `model: null` to force baseline-only operation.
 */
export async function createRuntime(opts: { model?: ForecastModel | null; relay?: PayoutRelay; log?: (m: string) => void } = {}): Promise<Runtime> {
  const config = await loadConfig();
  const store = new DataStore(config.env.DOMINO_DATA_DIR);
  const writer = new HederaWriter(config.env.HEDERA_NETWORK, config.operator);
  const reader = new MirrorReader(config.env.HEDERA_MIRROR_URL);
  const e = config.env;
  // The free Pyth plan has no Hermes key but does give MCP access; prefer MCP when its token is set.
  const pyth: PriceSource = e.PYTH_PRO_ACCESS_TOKEN
    ? new PythMcpClient({ accessToken: e.PYTH_PRO_ACCESS_TOKEN, url: e.PYTH_MCP_URL, symbols: e.PYTH_MCP_SYMBOLS ? JSON.parse(e.PYTH_MCP_SYMBOLS) : undefined })
    : new PythClient({ baseUrl: e.PYTH_HERMES_URL, apiKey: e.PYTH_API_KEY });
  const priceDelaySec = e.PYTH_DELAY_SEC ?? (e.PYTH_PRO_ACCESS_TOKEN ? 960 : 0);
  const kalshi = new KalshiClient({ baseUrl: config.env.KALSHI_API_URL });
  const bls = new BlsClient({ apiKey: config.env.BLS_API_KEY });
  let treasury: Runtime["treasury"];
  let relay = opts.relay;
  if (process.env.BLOX_ACCOUNT_ADDRESS && process.env.PAYOUT_VAULT_ADDRESS) {
    const t = await openTreasury();
    relay ??= t.client;
    treasury = {
      status: () => t.client.status() as Promise<TreasuryStatusResponse>,
      approveReady: () => t.client.approveReady(),
    };
  }
  const llm = e.DOMINO_LLM ?? (e.GROQ_API_KEY ? "groq" : "claude");
  let markets: Runtime["markets"];
  const log = opts.log ?? ((m: string) => console.log(`${new Date().toISOString()} ${m}`));
  if (process.env.MARKET_RESOLVER_KEY) {
    // One client per network with a deployment (Hedera testnet is home; Base Sepolia holds the first market).
    const deployments = await loadDeployments();
    const clients = deployments.map((dep) => ({
      network: dep.key ?? "base-sepolia",
      client: new MarketsClient({
        network: dep.key ?? "base-sepolia",
        factory: dep.factory,
        collateral: dep.collateral,
        privateKey: process.env.MARKET_RESOLVER_KEY as `0x${string}`,
      }),
    }));
    if (clients.length > 0) {
      markets = {
        relay: async () => {
          const total: MarketRelayResult = { resolved: 0, cancelled: 0, skipped: 0, errors: 0 };
          for (const { network, client } of clients) {
            const r = await relayMarkets(
              client,
              {
                async chain(chainId) {
                  if (!(await store.chain(chainId))) return undefined;
                  const { entry, ledger } = await domino.ledger(chainId);
                  return { spec: entry.spec, ledger };
                },
              },
              (m) => log(`[${network}] ${m}`),
            );
            for (const k of Object.keys(total) as (keyof MarketRelayResult)[]) total[k] += r[k];
          }
          return total;
        },
      };
    } else {
      log("markets relay disabled: no market deployments");
    }
  }
  const model =
    opts.model === null
      ? undefined
      : (opts.model ?? (llm === "groq" ? new GroqForecastModel({ apiKey: e.GROQ_API_KEY, model: e.GROQ_MODEL }) : new ClaudeForecastModel()));
  const domino = new Domino({
    config,
    store,
    hcs: {
      createTopic: (memo) => writer.createTopic(memo),
      submit: async (as, topicId, msg) => {
        const r = await writer.submit(as, topicId, msg);
        reader.invalidate(topicId);
        return r;
      },
    },
    reader,
    pyth,
    priceDelaySec,
    kalshi,
    bls,
    model,
    relay,
    log: opts.log ?? ((m) => console.log(`${new Date().toISOString()} ${m}`)),
  });
  return { config, store, domino, writer, pyth, treasury, markets };
}
