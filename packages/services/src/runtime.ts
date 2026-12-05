import { ClaudeForecastModel, type ForecastModel } from "@domino/agents";
import { BlsClient, KalshiClient, PythClient } from "@domino/oracle";
import { openTreasury } from "@domino/treasury";
import { loadConfig, type Config } from "./config.js";
import { Domino, type PayoutRelay } from "./domino.js";
import { HederaWriter, MirrorReader } from "./io.js";
import { DataStore } from "./store.js";
import type { TreasuryStatusResponse } from "./treasury-contract.js";

export interface Runtime {
  config: Config;
  store: DataStore;
  domino: Domino;
  writer: HederaWriter;
  pyth: PythClient;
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
  const pyth = new PythClient({ baseUrl: config.env.PYTH_HERMES_URL, apiKey: config.env.PYTH_API_KEY });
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
  const model = opts.model === null ? undefined : (opts.model ?? new ClaudeForecastModel());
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
    kalshi,
    bls,
    model,
    relay,
    log: opts.log ?? ((m) => console.log(`${new Date().toISOString()} ${m}`)),
  });
  return { config, store, domino, writer, pyth, treasury };
}
