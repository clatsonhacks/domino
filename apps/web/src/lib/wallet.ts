"use client";

import { useQuery } from "@tanstack/react-query";
import { createPublicClient, encodeFunctionData, erc20Abi, http, parseAbi, type Address, type EIP1193Provider, type Hex } from "viem";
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
/** Circle's faucet: choose Hedera Testnet, USDC. */
export const USDC_FAUCET = "https://faucet.circle.com";
/** Domino's test dollar (tUSDC): markets the USDC faucet cannot fund pay in it; anyone may claim 1,000 a day. */
export const TEST_DOLLAR: Address = "0xd60e1c63795ef5fa999b6dd0bb31a69479e2a7c9";
export const txUrl = (h: string) => `https://hashscan.io/testnet/transaction/${h}`;

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

const pub = createPublicClient({ chain: HEDERA, transport: http(RPC) });

type WalletState = { address: Address | null; error: string | null; busy: boolean; set(p: Partial<Pick<WalletState, "address" | "error" | "busy">>): void };
export const useWallet = create<WalletState>()((set) => ({ address: null, error: null, busy: false, set: (p) => set(p) }));

/** Wallet errors in plain words (EIP-1193 codes). */
export function walletError(e: unknown): string {
  const err = e as { code?: number; message?: string; cause?: { code?: number } };
  const code = err.code ?? err.cause?.code;
  if (code === 4001) return "You rejected the request in MetaMask.";
  if (code === -32002) return "MetaMask already has a request waiting: click the MetaMask icon in the browser toolbar and answer it.";
  if (code === 4100) return "MetaMask has not authorised this site for that account: open MetaMask and connect it to this page.";
  return (err.message ?? "the wallet refused").split("\n")[0]!.trim();
}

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
  const st = useWallet.getState();
  const eth = provider();
  if (!eth) {
    st.set({ error: "No wallet in this browser. Open the site in Chrome (or Brave/Edge) with the MetaMask extension installed, then reload." });
    return null;
  }
  st.set({ busy: true, error: null });
  try {
    const [a] = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
    if (!a) throw new Error("MetaMask did not share an account");
    // connected from here on; switching the network is a second, separate prompt
    st.set({ address: a });
    try {
      await ensureHedera(eth);
    } catch (e) {
      st.set({ error: `Connected, but not on Hedera Testnet yet: ${walletError(e)} You can retry from the wallet button.` });
    }
    return a;
  } catch (e) {
    st.set({ error: walletError(e) });
    return null;
  } finally {
    useWallet.getState().set({ busy: false });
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

/**
 * Forget the wallet here and ask MetaMask to drop this site's permission too, so a reload does not
 * reconnect silently. Older wallets without wallet_revokePermissions just disconnect locally.
 */
export async function disconnectWallet(): Promise<void> {
  useWallet.getState().set({ address: null, error: null });
  try {
    await provider()?.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] } as never);
  } catch {
    /* not supported: the local disconnect is enough until the next Connect */
  }
}

/** `value` (optional) is HBAR in weibars, hex; USDC markets send none (approve, then buy). */
type Prepared = { network: string; transactions: { to: Address; data: Hex; value?: Hex; what: string }[] };

/**
 * Ask the API for the unsigned transactions of a `prepare_*` tool and send each from the wallet,
 * waiting for every receipt. `onStep` reports progress ("approve 2.61 USDC", "buy 5 shares").
 */
export async function signPrepared(tool: string, input: unknown, onStep?: (what: string) => void): Promise<Hex[]> {
  const eth = provider();
  if (!eth || !useWallet.getState().address) throw new Error("connect your wallet first");
  // Ask the wallet which account it has authorised for this site right now (it may have been
  // switched or the permission revoked since the page loaded), and send from exactly that one.
  let [account] = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
  if (!account) throw new Error("the wallet did not authorise an account for this site");
  useWallet.getState().set({ address: account });
  const r = await callAgentTool<Prepared>(tool, input, null);
  if (!r.ok) throw new Error(r.error);
  if (r.result.network !== "hedera-testnet" && r.result.network !== "hedera-tusdc") throw new Error(`this market is on ${r.result.network}; wallet trading runs on Hedera testnet`);
  return sendAll(eth, account, r.result.transactions, onStep);
}

/** Claim 1,000 test dollars (once a day) from the tUSDC faucet, signed by the wallet. */
export async function claimTestDollars(onStep?: (what: string) => void): Promise<Hex[]> {
  const eth = provider();
  if (!eth || !useWallet.getState().address) throw new Error("connect your wallet first");
  const [account] = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
  if (!account) throw new Error("the wallet did not authorise an account for this site");
  const last = await pub.readContract({ address: TEST_DOLLAR, abi: parseAbi(["function lastFaucet(address) view returns (uint256)"]), functionName: "lastFaucet", args: [account] });
  const next = Number(last) + 86_400;
  if (last > 0n && Date.now() / 1000 < next) throw new Error(`you claimed today already; next claim after ${new Date(next * 1000).toUTCString().slice(5, 22)} UTC`);
  return sendAll(eth, account, [{ to: TEST_DOLLAR, data: encodeFunctionData({ abi: parseAbi(["function faucet()"]), functionName: "faucet" }), what: "claim 1,000 test dollars" }], onStep);
}

async function sendAll(eth: EIP1193Provider, account: Address, txs: Prepared["transactions"], onStep?: (what: string) => void): Promise<Hex[]> {
  await ensureHedera(eth);
  const hashes: Hex[] = [];
  for (const tx of txs) {
    onStep?.(tx.what);
    // Estimate with a margin:
    // Hedera bills at least 80% of the gas limit, so it is kept close to what the call needs.
    let gas: bigint;
    try {
      gas = ((await pub.estimateGas({ account, to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : undefined })) * 13n) / 10n;
    } catch {
      gas = 800_000n;
    }
    // straight to the wallet: no library-side filling, so MetaMask sees one plain request
    const send = (from: Address) =>
      eth.request({ method: "eth_sendTransaction", params: [{ from, to: tx.to, data: tx.data, gas: `0x${gas.toString(16)}`, ...(tx.value ? { value: tx.value } : {}) }] } as never) as Promise<Hex>;
    let hash: Hex;
    try {
      try {
        hash = await send(account);
      } catch (e) {
        if ((e as { code?: number }).code !== 4100) throw e;
        // 4100: this site is not authorised for that account. Reopen MetaMask's account picker
        // so the user can tick the account (or pick another), then try once more.
        await eth.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] } as never);
        const [again] = (await eth.request({ method: "eth_accounts" })) as Address[];
        if (!again) throw e;
        account = again;
        useWallet.getState().set({ address: again });
        hash = await send(again);
      }
    } catch (e) {
      const err = e as { code?: number; message?: string };
      if (err.code === 4001) throw new Error("you rejected it in MetaMask");
      if (err.code === 4100)
        throw new Error(
          `MetaMask will not sign from ${account.slice(0, 6)}…${account.slice(-4)}. Institutional or snap accounts cannot send here: in MetaMask add a normal account (Add account → Ethereum account), select it, and connect again.`,
        );
      throw new Error(`MetaMask refused (${err.code ?? "?"}): ${(err.message ?? "").split(String.fromCharCode(10))[0]}`);
    }
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (rc.status !== "success") throw new Error(`${tx.what} reverted on Hedera (${hash})`);
    hashes.push(hash);
  }
  return hashes;
}

export const hbarBalance = (a: Address) => pub.getBalance({ address: a });

/** `usdc`: what most markets pay in; `tusdc`: Domino's test dollar; `hbar`: gas. */
export type WalletInfo = Pick<AccountInfo, "address" | "positions"> & { usdc: number; tusdc: number; hbar: number };

/** The connected wallet's USDC (what markets pay in), HBAR (gas) and its positions in every Hedera market. */
export function useWalletInfo() {
  const address = useWallet((s) => s.address);
  return useQuery<WalletInfo>({
    queryKey: ["wallet", address],
    enabled: !!address,
    refetchInterval: 15_000,
    queryFn: async () => {
      // balance straight from the RPC (full precision), positions from the API
      const [r, hbar, td] = await Promise.all([
        callAgentTool<{ address: Address; usdc: string; positions: WalletInfo["positions"] }>("wallet", { address }, null),
        hbarBalance(address!),
        pub.readContract({ address: TEST_DOLLAR, abi: erc20Abi, functionName: "balanceOf", args: [address!] }).catch(() => 0n),
      ]);
      if (!r.ok) throw new Error(r.error);
      return { ...r.result, usdc: Number(r.result.usdc), tusdc: Number(td) / 1e6, hbar: Number(hbar) / 1e18 };
    },
  });
}
