import { canonicalJson, sha256Hex, type ChainForecast, type ChainSpec } from "@domino/core";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseEventLogs,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
  zeroAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { network as networkInfo, type MarketsNetwork } from "./networks.js";
import { erc20Abi, factoryAbi, marketAbi, STATUS, testDollarAbi, type MarketStatus } from "./abi.js";
import { jointProbabilities, nodeOrder, WAD } from "./joint.js";

export interface MarketsConfig {
  /** Defaults to hedera-testnet. */
  network?: MarketsNetwork;
  factory: Address;
  /** The collateral token: Circle's USDC on Hedera (HTS, via its ERC-20 facade). address(0) = native HBAR (older markets). */
  collateral: Address;
  rpcUrl?: string;
  chain?: Chain;
  privateKey?: Hex;
}

export interface MarketView {
  address: Address;
  chainId: string;
  status: MarketStatus;
  nodeCount: number;
  b: bigint;
  feeBps: number;
  lossBound: bigint;
  resolver: Address;
  creator: Address;
  alive: bigint;
  resolvedMask: number;
  outcomeMask: number;
  finalState: number;
  /** P(node i happened), WAD. */
  nodePrices: bigint[];
  /** Probability of each of the 2^n paths, WAD (0 for paths already ruled out). */
  statePrices: bigint[];
}

const SLIPPAGE_DEFAULT_BPS = 100;

/**
 * Markets pay in USDC: Circle's native USDC on Hedera (HTS token 0.0.429274 on testnet, 6 decimals),
 * so 1 share = 1e6 base units = 1 USDC. Gas is paid in HBAR, as on any Hedera account.
 */
export const DECIMALS = 6;
export const UNIT = 10n ** BigInt(DECIMALS);
export const SYMBOL = "USDC";
/** Circle's USDC on Hedera, as an EVM address (long-zero form of the token id). */
export const USDC_ADDRESS: Record<"hedera-testnet" | "hedera-mainnet", Address> = {
  "hedera-testnet": "0x0000000000000000000000000000000000068cda", // 0.0.429274
  "hedera-mainnet": "0x000000000000000000000000000000000006f89a", // 0.0.456858
};
/** Native HBAR inside the EVM is in tinybars; JSON-RPC values are weibars (x 1e10). */
const WEIBAR_PER_TINYBAR = 10_000_000_000n;

/** Worst-case loss of the market maker, b * ln(S0 / w_min), in collateral units (rounded up). */
export function lossBoundOf(openingProbs: bigint[], b: bigint): bigint {
  const sum = openingProbs.reduce((a, c) => a + c, 0n);
  const min = openingProbs.reduce((a, c) => (c < a ? c : a), openingProbs[0]!);
  const ratio = Number(sum) / Number(min);
  return BigInt(Math.ceil(Number(b) * Math.log(ratio)));
}

export class MarketsClient {
  readonly pub: PublicClient;
  readonly wallet?: WalletClient;
  readonly account?: Account;
  readonly factory: Address;
  readonly collateral: Address;
  readonly network: MarketsNetwork;
  private readonly chain: Chain;

  constructor(cfg: MarketsConfig) {
    const net = networkInfo(cfg.network);
    this.network = net.id;
    this.chain = cfg.chain ?? net.chain;
    this.factory = cfg.factory;
    this.collateral = cfg.collateral;
    const transport = http(cfg.rpcUrl ?? net.rpcUrl);
    this.pub = createPublicClient({ chain: this.chain, transport }) as PublicClient;
    if (cfg.privateKey) {
      this.account = privateKeyToAccount(cfg.privateKey);
      this.wallet = createWalletClient({ account: this.account, chain: this.chain, transport });
    }
  }

  private need(): { wallet: WalletClient; account: Account } {
    if (!this.wallet || !this.account) throw new Error("this action needs a private key");
    return { wallet: this.wallet, account: this.account };
  }

  /** True when the collateral is the native coin (HBAR), paid with msg.value. */
  get native(): boolean {
    return this.collateral.toLowerCase() === zeroAddress;
  }

  /** `value` in tinybars (base units); sent as weibars over JSON-RPC. */
  private async send(address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[], value = 0n): Promise<Hex> {
    const { wallet, account } = this.need();
    const { request } = await this.pub.simulateContract({
      address,
      abi: abi as never,
      functionName: functionName as never,
      args: args as never,
      account,
      ...(value > 0n ? { value: value * WEIBAR_PER_TINYBAR } : {}),
    } as never);
    const hash = await wallet.writeContract(request as never);
    const rx = await this.pub.waitForTransactionReceipt({ hash });
    if (rx.status !== "success") throw new Error(`${functionName} reverted: ${hash}`);
    return hash;
  }

  /** Collateral balance in base units (USDC: 6 decimals). */
  async balance(who: Address): Promise<bigint> {
    if (this.native) return (await this.pub.getBalance({ address: who })) / WEIBAR_PER_TINYBAR;
    return (await this.pub.readContract({ address: this.collateral, abi: erc20Abi, functionName: "balanceOf", args: [who] })) as bigint;
  }

  /** Make sure this wallet holds `amount` (base units) of the collateral. */
  async ensureFunds(amount: bigint): Promise<void> {
    const { account } = this.need();
    const have = await this.balance(account.address);
    if (have >= amount) return;
    // Domino's test dollar has its own faucet (1,000 a day per address): use it before giving up.
    if (this.network === "hedera-tusdc") {
      try {
        await this.send(this.collateral, testDollarAbi, "faucet", []);
        if ((await this.balance(account.address)) >= amount) return;
      } catch {
        /* claimed today already */
      }
    }
    throw new Error(`not enough ${this.native ? "HBAR" : this.network === "hedera-tusdc" ? "tUSDC" : SYMBOL}: need ${fromUnits(amount)}, have ${fromUnits(have)} (${this.network === "hedera-tusdc" ? "tUSDC faucet: once a day" : "testnet USDC: faucet.circle.com, Hedera Testnet"})`);
  }

  async ensureAllowance(spender: Address, amount: bigint): Promise<void> {
    if (this.native) return; // HBAR is sent with the call; nothing to approve
    const { account } = this.need();
    const have = (await this.pub.readContract({ address: this.collateral, abi: erc20Abi, functionName: "allowance", args: [account.address, spender] })) as bigint;
    if (have >= amount) return;
    await this.send(this.collateral, erc20Abi, "approve", [spender, amount]);
  }

  /**
   * Create a market for a chain, opening at the prices a forecast implies. The creator's deposit
   * covers the maker's worst-case loss (plus 1%).
   */
  async create(args: {
    spec: ChainSpec;
    forecast: ChainForecast;
    b: bigint;
    resolver: Address;
    feeRecipient: Address;
    feeBps?: number;
    deposit?: bigint;
  }): Promise<{ market: Address; hash: Hex; openingProbs: bigint[]; deposit: bigint; lossBound: bigint }> {
    const openingProbs = jointProbabilities(args.spec, args.forecast);
    const lossBound = lossBoundOf(openingProbs, args.b);
    const deposit = args.deposit ?? lossBound + lossBound / 100n + UNIT / 100n;
    await this.ensureFunds(deposit);
    await this.ensureAllowance(this.factory, deposit);
    const hash = await this.send(this.factory, factoryAbi, "create", [
      {
        resolver: args.resolver,
        feeRecipient: args.feeRecipient,
        nodeCount: nodeOrder(args.spec).length,
        feeBps: args.feeBps ?? 100,
        b: args.b,
        deposit,
        chainId: args.spec.id,
        specHash: `0x${sha256Hex(canonicalJson(args.spec))}` as Hex,
        openingProbs,
      },
    ], this.native ? deposit : 0n);
    const rx = await this.pub.getTransactionReceipt({ hash });
    const logs = parseEventLogs({ abi: factoryAbi, logs: rx.logs, eventName: "MarketCreated" });
    const market = logs[0]?.args.market;
    if (!market) throw new Error("MarketCreated event not found");
    return { market, hash, openingProbs, deposit, lossBound };
  }

  async list(): Promise<Address[]> {
    const n = (await this.pub.readContract({ address: this.factory, abi: factoryAbi, functionName: "marketCount" })) as bigint;
    const out: Address[] = [];
    for (let i = 0n; i < n; i++) {
      out.push((await this.pub.readContract({ address: this.factory, abi: factoryAbi, functionName: "markets", args: [i] })) as Address);
    }
    return out;
  }

  async view(market: Address): Promise<MarketView> {
    const r = <T>(functionName: string, args: readonly unknown[] = []) =>
      this.pub.readContract({ address: market, abi: marketAbi, functionName: functionName as never, args: args as never }) as Promise<T>;
    const [status, chainId, nodeCount, b, feeBps, lossBound, resolver, creator, alive, resolvedMask, outcomeMask, finalState, nodePrices, statePrices] =
      await Promise.all([
        r<number>("status"),
        r<string>("chainId"),
        r<number>("nodeCount"),
        r<bigint>("b"),
        r<number>("feeBps"),
        r<bigint>("lossBound"),
        r<Address>("resolver"),
        r<Address>("creator"),
        r<bigint>("alive"),
        r<number>("resolvedMask"),
        r<number>("outcomeMask"),
        r<number>("finalState"),
        r<readonly bigint[]>("nodePrices"),
        r<readonly bigint[]>("statePrices"),
      ]);
    return {
      address: market,
      chainId,
      status: STATUS[Number(status)]!,
      nodeCount: Number(nodeCount),
      b,
      feeBps: Number(feeBps),
      lossBound,
      resolver,
      creator,
      alive,
      resolvedMask: Number(resolvedMask),
      outcomeMask: Number(outcomeMask),
      finalState: Number(finalState),
      nodePrices: [...nodePrices],
      statePrices: [...statePrices],
    };
  }

  /** The spec hash a market was created for. */
  async specHashOf(market: Address): Promise<Hex> {
    return (await this.pub.readContract({ address: market, abi: marketAbi, functionName: "specHash" })) as Hex;
  }

  async eventPrice(market: Address, mask: bigint): Promise<bigint> {
    return (await this.pub.readContract({ address: market, abi: marketAbi, functionName: "eventPrice", args: [mask] })) as bigint;
  }

  async quoteBuy(market: Address, mask: bigint, amount: bigint): Promise<{ cost: bigint; fee: bigint; total: bigint }> {
    const [cost, fee] = (await this.pub.readContract({ address: market, abi: marketAbi, functionName: "quoteBuy", args: [mask, amount] })) as [bigint, bigint];
    return { cost, fee, total: cost + fee };
  }

  async quoteSell(market: Address, mask: bigint, amount: bigint): Promise<{ proceeds: bigint; fee: bigint; net: bigint }> {
    const [proceeds, fee] = (await this.pub.readContract({ address: market, abi: marketAbi, functionName: "quoteSell", args: [mask, amount] })) as [bigint, bigint];
    return { proceeds, fee, net: proceeds - fee };
  }

  /** Buy `amount` shares of an event; pays at most the quote plus slippage. */
  async buy(market: Address, mask: bigint, amount: bigint, slippageBps = SLIPPAGE_DEFAULT_BPS): Promise<{ hash: Hex; quote: { cost: bigint; fee: bigint; total: bigint } }> {
    const quote = await this.quoteBuy(market, mask, amount);
    const maxCost = quote.total + (quote.total * BigInt(slippageBps)) / 10_000n + 1n;
    await this.ensureFunds(maxCost);
    await this.ensureAllowance(market, maxCost);
    const hash = await this.send(market, marketAbi, "buy", [mask, amount, maxCost], this.native ? maxCost : 0n);
    return { hash, quote };
  }

  async sell(market: Address, mask: bigint, amount: bigint, slippageBps = SLIPPAGE_DEFAULT_BPS): Promise<{ hash: Hex; quote: { proceeds: bigint; fee: bigint; net: bigint } }> {
    const quote = await this.quoteSell(market, mask, amount);
    const minProceeds = quote.net - (quote.net * BigInt(slippageBps)) / 10_000n - 1n;
    const hash = await this.send(market, marketAbi, "sell", [mask, amount, minProceeds > 0n ? minProceeds : 0n]);
    return { hash, quote };
  }

  /** Shares held per state (only states with a balance). */
  async positions(market: Address, user: Address, nodeCount: number): Promise<{ state: number; shares: bigint }[]> {
    const out: { state: number; shares: bigint }[] = [];
    for (let s = 0; s < 2 ** nodeCount; s++) {
      const sh = (await this.pub.readContract({ address: market, abi: marketAbi, functionName: "shares", args: [user, s] })) as bigint;
      if (sh > 0n) out.push({ state: s, shares: sh });
    }
    return out;
  }

  resolveNode(market: Address, node: number, happened: boolean): Promise<Hex> {
    return this.send(market, marketAbi, "resolveNode", [node, happened]);
  }

  cancel(market: Address): Promise<Hex> {
    return this.send(market, marketAbi, "cancel", []);
  }

  redeem(market: Address): Promise<Hex> {
    return this.send(market, marketAbi, "redeem", []);
  }

  refund(market: Address): Promise<Hex> {
    return this.send(market, marketAbi, "refund", []);
  }

  claimCreator(market: Address): Promise<Hex> {
    return this.send(market, marketAbi, "claimCreator", []);
  }

  claimFees(market: Address): Promise<Hex> {
    return this.send(market, marketAbi, "claimFees", []);
  }
}

/** Whole USDC (or shares) to base units. */
export const toUnits = (x: number): bigint => BigInt(Math.round(x * 1e6));
export const fromWad = (x: bigint): number => Number((x * 10_000n) / WAD) / 10_000;
export const fromUnits = (x: bigint): number => Number(x) / 1e6;
