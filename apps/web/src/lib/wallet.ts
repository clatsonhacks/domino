"use client";

import { useQuery } from "@tanstack/react-query";
import { createPublicClient, createWalletClient, custom, http, type Address, type EIP1193Provider, type Hex } from "viem";
import { hederaTestnet } from "viem/chains";
import { create } from "zustand";
import { callAgentTool, type AccountInfo } from "./markets";

/**
 * Trading from your own wallet (MetaMask or any injected EVM wallet) on Hedera testnet.
 * The Domino API only PREPARES unsigned transactions (prepare_buy, prepare_sell, ...); the
 * wallet signs and sends them, so no Domino account or key is involved.
 */

export const HEDERA = hederaTestnet; // chain id 296
const RPC = "https://testnet.hashio.io/api";
export const HBAR_FAUCET = "https://portal.hedera.com/faucet";
export const txUrl = (h: string) => `https://hashscan.io/testnet/transaction/${h}`;

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

const pub = createPublicClient({ chain: HEDERA, transport: http(RPC) });

type WalletState = { address: Address | null; error: string | null; set(p: Partial<Pick<WalletState, "address" | "error">>): void };
export const useWallet = create<WalletState>()((set) => ({ address: null, error: null, set: (p) => set(p) }));

/**
 * The injected wallet to use. With several wallet extensions installed,
 * window.ethereum may be another wallet that has never authorised this site; prefer
 * MetaMask when it is among them.
 */
export function provider(): EIP1193Provider | undefined {
  if (typeof window === "undefined" || !window.ethereum) return undefined;
  const list = (window.ethereum as EIP1193Provider & { providers?: (EIP1193Provider & { isMetaMask?: boolean })[] }).providers;
  return list?.find((p) => p.isMetaMask) ?? window.ethereum;
}

export const hasWallet = () => !!provider();

async function ensureHedera(eth: EIP1193Provider) {
  const hex = `0x${HEDERA.id.toString(16)}` as const;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    // 4902: the wallet does not know the chain yet
    if ((e as { code?: number }).code !== 4902) throw e;
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: hex, chainName: "Hedera Testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: [RPC], blockExplorerUrls: ["https://hashscan.io/testnet"] }],
    });
  }
}

export async function connectWallet(): Promise<Address | null> {
  const eth = provider();
  if (!eth) {
    useWallet.getState().set({ error: "No wallet found. Install MetaMask, then reload." });
    return null;
  }
  try {
    const [a] = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
    await ensureHedera(eth);
    useWallet.getState().set({ address: a ?? null, error: null });
    return a ?? null;
  } catch (e) {
    useWallet.getState().set({ error: (e as Error).message.split("\n")[0] ?? "the wallet refused" });
    return null;
  }
}

/** Reconnect silently if the site is already authorised in the wallet; follow account switches. */
export function watchWallet(): () => void {
  const eth = provider();
  if (!eth) return () => {};
  void (eth.request({ method: "eth_accounts" }) as Promise<Address[]>).then(([a]) => a && useWallet.getState().set({ address: a }));
  const onAccounts = (as: unknown) => useWallet.getState().set({ address: ((as as Address[])[0] ?? null) as Address | null });
  eth.on?.("accountsChanged", onAccounts as never);
  return () => eth.removeListener?.("accountsChanged", onAccounts as never);
}

export const disconnectWallet = () => useWallet.getState().set({ address: null });

type Prepared = { network: string; transactions: { to: Address; data: Hex; what: string }[] };

/**
 * Ask the API for the unsigned transactions of a `prepare_*` tool and send each from the wallet,
 * waiting for every receipt. `onStep` reports progress ("approve 5.1 tUSDC", "buy 5 shares").
 */
export async function signPrepared(tool: string, input: unknown, onStep?: (what: string) => void): Promise<Hex[]> {
  const eth = provider();
  if (!eth || !useWallet.getState().address) throw new Error("connect your wallet first");
  // Ask the wallet which account it has authorised for this site right now (it may have been
  // switched or the permission revoked since the page loaded), and send from exactly that one.
  const [account] = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
  if (!account) throw new Error("the wallet did not authorise an account for this site");
  useWallet.getState().set({ address: account });
  const r = await callAgentTool<Prepared>(tool, input, null);
  if (!r.ok) throw new Error(r.error);
  if (r.result.network !== "hedera-testnet") throw new Error(`this market is on ${r.result.network}; wallet trading runs on Hedera testnet`);
  await ensureHedera(eth);
  const wallet = createWalletClient({ account, chain: HEDERA, transport: custom(eth) });
  const hashes: Hex[] = [];
  for (const tx of r.result.transactions) {
    onStep?.(tx.what);
    let hash: Hex;
    try {
      hash = await wallet.sendTransaction({ to: tx.to, data: tx.data });
    } catch (e) {
      const code = (e as { code?: number; cause?: { code?: number } }).code ?? (e as { cause?: { code?: number } }).cause?.code;
      if (code === 4001) throw new Error("you rejected it in the wallet");
      if (code === 4100) throw new Error("the wallet has not authorised this site for that account: open MetaMask, pick the connected account (or connect this one to localhost:3000), then try again");
      throw e;
    }
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (rc.status !== "success") throw new Error(`${tx.what} reverted on Hedera (${hash})`);
    hashes.push(hash);
  }
  return hashes;
}

export const hbarBalance = (a: Address) => pub.getBalance({ address: a });

export type WalletInfo = Pick<AccountInfo, "address" | "tUSDC" | "positions"> & { hbar: number };

/** The connected wallet's tUSDC, HBAR (for gas) and positions in every Hedera market. */
export function useWalletInfo() {
  const address = useWallet((s) => s.address);
  return useQuery<WalletInfo>({
    queryKey: ["wallet", address],
    enabled: !!address,
    refetchInterval: 15_000,
    queryFn: async () => {
      const [r, hbar] = await Promise.all([callAgentTool<Omit<WalletInfo, "hbar">>("wallet", { address }, null), hbarBalance(address!)]);
      if (!r.ok) throw new Error(r.error);
      return { ...r.result, hbar: Number(hbar) / 1e18 };
    },
  });
}
