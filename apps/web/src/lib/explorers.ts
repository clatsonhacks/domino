const HEDERA_NET = process.env.NEXT_PUBLIC_HEDERA_NETWORK ?? "testnet";

export const hashscan = {
  topic: (id: string) => `https://hashscan.io/${HEDERA_NET}/topic/${id}`,
  /** Per-message link: HashScan resolves a topic message by consensus timestamp. */
  message: (consensusTimestamp: string) => `https://hashscan.io/${HEDERA_NET}/transaction/${consensusTimestamp}`,
  account: (id: string) => `https://hashscan.io/${HEDERA_NET}/account/${id}`,
  tx: (txId: string) => `https://hashscan.io/${HEDERA_NET}/transaction/${txId}`,
};

export const basescan = {
  tx: (h: string, base = "https://sepolia.basescan.org") => `${base.replace(/\/$/, "")}/tx/${h}`,
  address: (a: string, base = "https://sepolia.basescan.org") => `${base.replace(/\/$/, "")}/address/${a}`,
};

/** Sim topics (0.0.9xxx from `domino sim`) do not exist on testnet; we still render the link but mark it. */
export function isRealHederaId(id: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(id);
}
