import type { Chain } from "viem";
import { baseSepolia, hederaTestnet } from "viem/chains";

/**
 * hedera-testnet: markets paid in Circle's USDC. hedera-tusdc: the same Hedera testnet, a second factory whose
 * markets are paid in Domino's test dollar (tUSDC, free from its faucet), for markets the USDC faucet cannot fund.
 */
export type MarketsNetwork = "hedera-testnet" | "hedera-tusdc" | "base-sepolia";

/** Both Hedera factories run on the same chain (296); they differ only in what their markets pay in. */
export const isHedera = (n: string): n is "hedera-testnet" | "hedera-tusdc" => n === "hedera-testnet" || n === "hedera-tusdc";
export const HEDERA_NETWORKS = ["hedera-testnet", "hedera-tusdc"] as const;

export interface NetworkInfo {
  id: MarketsNetwork;
  chain: Chain;
  rpcUrl: string;
  address(a: string): string;
  tx(h: string): string;
}

/**
 * Where Domino Markets run. Hedera testnet is the home network (the agents, forecasts and
 * resolutions are on Hedera); Base Sepolia keeps the first deployment, next to the Bloxchain treasury.
 */
export const NETWORKS: Record<MarketsNetwork, NetworkInfo> = {
  "hedera-testnet": {
    id: "hedera-testnet",
    chain: hederaTestnet,
    rpcUrl: process.env.HEDERA_EVM_RPC_URL || "https://testnet.hashio.io/api",
    address: (a) => `https://hashscan.io/testnet/contract/${a}`,
    tx: (h) => `https://hashscan.io/testnet/transaction/${h}`,
  },
  "hedera-tusdc": {
    id: "hedera-tusdc",
    chain: hederaTestnet,
    rpcUrl: process.env.HEDERA_EVM_RPC_URL || "https://testnet.hashio.io/api",
    address: (a) => `https://hashscan.io/testnet/contract/${a}`,
    tx: (h) => `https://hashscan.io/testnet/transaction/${h}`,
  },
  "base-sepolia": {
    id: "base-sepolia",
    chain: baseSepolia,
    rpcUrl: process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
    address: (a) => `https://sepolia.basescan.org/address/${a}`,
    tx: (h) => `https://sepolia.basescan.org/tx/${h}`,
  },
};

export function network(id: string | undefined): NetworkInfo {
  const n = NETWORKS[(id ?? "hedera-testnet") as MarketsNetwork];
  if (!n) throw new Error(`unknown markets network ${id} (hedera-testnet | hedera-tusdc | base-sepolia)`);
  return n;
}
