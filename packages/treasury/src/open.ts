import { ChainAdapter, makeClients, type Clients } from "./chain.js";
import { TreasuryClient } from "./client.js";
import { loadTreasuryEnv, type TreasuryEnv } from "./config.js";
import { FileStateStore } from "./state.js";

export interface OpenTreasury {
  env: TreasuryEnv;
  clients: Clients;
  chain: ChainAdapter;
  client: TreasuryClient;
}

/** Production wiring: env -> viem clients -> Bloxchain adapter -> TreasuryClient with a file-backed state. */
export async function openTreasury(env: TreasuryEnv = loadTreasuryEnv()): Promise<OpenTreasury> {
  const clients = makeClients(env);
  const chain = new ChainAdapter(clients, env);
  const store = await FileStateStore.open(env.TREASURY_STATE_FILE);
  const client = new TreasuryClient(chain, store, { knownPayees: env.PAYEES });
  return { env, clients, chain, client };
}
