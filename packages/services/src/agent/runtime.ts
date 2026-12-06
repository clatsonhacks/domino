import { erc20Abi, loadDeployments, MarketsClient, testDollarAbi, toUnits, type MarketsNetwork } from "@domino/markets";
import { createPublicClient, createWalletClient, http, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet } from "viem/chains";
import type { Domino } from "../domino.js";
import type { MarketOps } from "../marketops.js";
import type { DataStore } from "../store.js";
import { AccountStore, checkTrade, fmt, recordSpend, type AgentAccount } from "./accounts.js";
import { checkConditions, type NewsItem } from "./scenario.js";
import type { ToolContext, TradingPort } from "./tools.js";
import { createWatcher, type Watcher } from "./watcher.js";

const HEDERA_RPC = process.env.HEDERA_EVM_RPC_URL || "https://testnet.hashio.io/api";
/** HBAR (for gas) and USDC (to trade) the operator gives a new agent account (testnet). */
const START_HBAR = Number(process.env.AGENT_START_HBAR ?? 5);
const START_USDC = Number(process.env.AGENT_START_USDC ?? 5);

export interface AgentRuntime {
  accounts: AccountStore;
  /** Tool context for a caller (anonymous when no account). */
  context(user?: AgentAccount): ToolContext;
  /** New agent account: key, API key, HBAR for gas and some USDC from the operator. */
  createAccount(label?: string): Promise<{ account: AgentAccount; apiKey: string; funding: string }>;
  /** Fire stop-loss / take-profit rules and scenario rules (settled events, odds, news) that are met. */
  runRules(): Promise<number>;
  /** The agent's ears: reads new headlines and writes suggestions the user can approve. */
  watcher: Watcher;
}

export async function createAgentRuntime(deps: { ops: MarketOps; store: DataStore; domino: Domino; dataDir: string; news?: { captures(): Promise<NewsItem[]> };
  /** Tests: the trading client to use instead of a live one. */
  port?: (network: MarketsNetwork, key: Hex) => TradingPort;
  log?: (m: string) => void }): Promise<AgentRuntime> {
  const log = deps.log ?? (() => {});
  const accounts = new AccountStore(deps.dataDir);
  const deployments = new Map((await loadDeployments()).map((d) => [d.key ?? "base-sepolia", d]));
  const client = (network: MarketsNetwork, key?: Hex): MarketsClient => {
    const d = deployments.get(network);
    if (!d) throw new Error(`no market deployment on ${network}`);
    return new MarketsClient({ network, factory: d.factory, collateral: d.collateral, privateKey: key });
  };

  const news = async (): Promise<NewsItem[]> => (deps.news ? [...(await deps.news.captures().catch(() => []))] : []);
  const watcher = createWatcher({ dataDir: deps.dataDir, markets: () => deps.ops.list(), news, log });

  const context = (user?: AgentAccount): ToolContext => ({
    news,
    insights: () => watcher.insights(),
    ops: deps.ops,
    store: deps.store,
    accounts,
    user,
    trading: (u, network) => client(network, u.privateKey) as unknown as TradingPort,
    reader: (network) => client(network) as unknown as TradingPort,
    collateral: (network) => deployments.get(network)!.collateral,
    postAction: async (chainId, msg) => void (await deps.domino.postAction(chainId, msg)),
  });

  return {
    accounts,
    context,
    watcher,

    async createAccount(label) {
      const { account, apiKey } = await accounts.create(label);
      let funding = "not funded";
      const op = process.env.HEDERA_OPERATOR_KEY;
      if (op && /^(0x)?[0-9a-fA-F]{64}$/.test(op)) {
        // Sending HBAR to a new EVM address creates its Hedera account (with automatic token
        // associations), so it can then receive USDC. HBAR pays gas; USDC is what markets pay in.
        const signer = privateKeyToAccount(`0x${op.replace(/^0x/, "")}`);
        const transport = http(HEDERA_RPC);
        const wallet = createWalletClient({ account: signer, chain: hederaTestnet, transport });
        const pub = createPublicClient({ chain: hederaTestnet, transport });
        const hash = await wallet.sendTransaction({ to: account.address, value: parseEther(String(START_HBAR)) });
        await pub.waitForTransactionReceipt({ hash });
        const c = client("hedera-testnet", account.privateKey);
        let usdc = "no USDC (the operator has none to give)";
        try {
          const units = toUnits(START_USDC);
          if ((await c.balance(signer.address)) >= units) {
            const t = await wallet.writeContract({ address: c.collateral, abi: erc20Abi, functionName: "transfer", args: [account.address, units], chain: hederaTestnet, account: signer });
            await pub.waitForTransactionReceipt({ hash: t });
            usdc = `${fmt(await c.balance(account.address))} USDC`;
          }
        } catch (e) {
          usdc = `no USDC (${(e as Error).message.split("\n")[0]})`;
        }
        // Test-dollar markets: the new account claims its own 1,000 tUSDC from the token's faucet.
        let tusdc = "";
        const td = deployments.get("hedera-tusdc");
        if (td) {
          try {
            const own = createWalletClient({ account: privateKeyToAccount(account.privateKey), chain: hederaTestnet, transport });
            const f = await own.writeContract({ address: td.collateral, abi: testDollarAbi, functionName: "faucet", args: [], chain: hederaTestnet, account: own.account! });
            await pub.waitForTransactionReceipt({ hash: f });
            tusdc = `, ${fmt(await client("hedera-tusdc").balance(account.address))} tUSDC (test dollars)`;
          } catch (e) {
            tusdc = `, no tUSDC (${(e as Error).message.split(/\r?\n/)[0]})`;
          }
        }
        funding = `${START_HBAR} HBAR for gas and ${usdc} from the operator${tusdc}; send USDC to ${account.address} to trade bigger`;
      }
      log(`agent account ${account.userId} created at ${account.address} (${funding})`);
      return { account, apiKey, funding };
    },

    async runRules() {
      let fired = 0;
      const listings = await deps.ops.list();
      // news captured by the oracle, newest first, read at most once a tick and only if a rule needs it
      let newsCache: NewsItem[] | undefined;
      const news = async () => (newsCache ??= deps.news ? [...(await deps.news.captures().catch(() => []))].sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt)) : []);
      for (const user of await accounts.list()) {
        let changed = false;
        for (const rule of user.rules) {
          if (rule.firedAt) continue;
          const m = listings.find((x) => x.address.toLowerCase() === rule.market.toLowerCase());
          if (!m || !m.chain) continue;
          const retire = (result: string) => {
            rule.firedAt = new Date().toISOString();
            rule.result = result;
            changed = true;
          };
          if (m.view.status !== "Open") {
            retire(`market ${m.view.status.toLowerCase()}; rule retired`);
            continue;
          }
          const chain = m.chain;
          const label = rule.kind === "scenario" ? `scenario ${rule.action}` : rule.kind.replace("_", "-");
          const post = (summary: string, txHash?: Hex, amount?: bigint) =>
            deps.domino
              .postAction(chain.chainId, { type: "action", user: user.userId, tool: rule.kind, chainId: chain.chainId, network: m.network, market: m.address, summary: summary.slice(0, 400), txHash, amountUnits: amount?.toString() })
              .catch(() => {});
          try {
            const t: TradingPort = deps.port ? deps.port(m.network, user.privateKey) : (client(m.network, user.privateKey) as unknown as TradingPort);
            const market = m.address as Address;
            const mask = BigInt(rule.mask);
            const price = Number(await t.eventPrice(market, mask)) / 1e18;
            let why: string[] = [];
            if (rule.kind === "scenario") {
              const odds = new Map<string, number>();
              for (const c of rule.when ?? []) if (c.type === "odds") odds.set(c.mask, Number(await t.eventPrice(market, BigInt(c.mask))) / 1e18);
              const needsNews = (rule.when ?? []).some((c) => c.type === "news");
              const fresh = needsNews ? (await news()).filter((n) => n.firstSeenAt > rule.createdAt) : [];
              const check = checkConditions(rule.when ?? [], { nodes: chain.nodes, resolvedMask: m.view.resolvedMask, outcomeMask: m.view.outcomeMask }, (k) => odds.get(k) ?? 0, fresh);
              if (JSON.stringify(check.why) !== JSON.stringify(rule.status)) {
                rule.status = check.why;
                changed = true;
              }
              if (check.impossible) {
                retire(`will not fire: ${check.why.find((w) => w.includes("cannot happen"))}`);
                continue;
              }
              if (!check.met) continue;
              why = check.why;
              if (rule.action === "alert") {
                retire(`scenario happened: ${why.join("; ")}${check.news ? ` (${check.news.url})` : ""}`);
                fired++;
                await post(`scenario alert: ${why.join("; ")}`);
                log(`[agent ${user.userId}] scenario ${rule.id}: ${rule.result}`);
                continue;
              }
            } else {
              const hit = rule.kind === "stop_loss" ? price <= rule.price : price >= rule.price;
              if (!hit) continue;
            }
            if (user.limits.killed) {
              retire("triggered, but the kill switch is on: nothing traded");
              continue;
            }
            const because = why.length ? ` because ${why.join("; ")}` : "";
            if (rule.kind === "scenario" && rule.action === "buy") {
              if (rule.maxPrice !== undefined && price > rule.maxPrice) {
                const s = `all conditions met; waiting for the price to fall to ${(rule.maxPrice * 100).toFixed(1)}% (now ${(price * 100).toFixed(1)}%)`;
                if (rule.status?.at(-1) !== s) {
                  rule.status = [...why, s];
                  changed = true;
                }
                continue;
              }
              const amount = BigInt(rule.shares);
              const q = await t.quoteBuy(market, mask, amount);
              const refused = checkTrade(user, market, q.total);
              if (refused) {
                retire(`all conditions met, but refused: ${refused}`);
                await post(`scenario buy refused by the account's limits: ${refused}`);
                continue;
              }
              const r = await t.buy(market, mask, amount, 300);
              recordSpend(user, q.total);
              retire(`bought ${fmt(amount)} shares at ${(price * 100).toFixed(1)}% for ${fmt(q.total)} USDC${because}`);
              fired++;
              await post(`scenario buy: ${rule.result}`, r.hash, q.total);
              log(`[agent ${user.userId}] scenario ${rule.id}: ${rule.result}`);
              continue;
            }
            // sell: the smallest holding across the event's still-possible paths
            const held = await t.positions(market, user.address, chain.nodes.length);
            let min: bigint | undefined;
            for (let s = 0; s < 2 ** chain.nodes.length; s++) {
              if (!((mask >> BigInt(s)) & 1n) || !((m.view.alive >> BigInt(s)) & 1n)) continue;
              const h = held.find((p) => p.state === s)?.shares ?? 0n;
              min = min === undefined || h < min ? h : min;
            }
            const amount = [BigInt(rule.shares), min ?? 0n].reduce((a, b) => (a < b ? a : b));
            if (amount <= 0n) {
              retire(`triggered${because}, but no shares left to sell`);
              continue;
            }
            const r = await t.sell(market, mask, amount, 300);
            retire(`sold ${fmt(amount)} shares at ${(price * 100).toFixed(1)}% for ${fmt(r.quote.net)} USDC${because}`);
            fired++;
            await post(`${label} fired: ${rule.result}`, r.hash, r.quote.net);
            log(`[agent ${user.userId}] ${label} ${rule.id}: ${rule.result}`);
          } catch (e) {
            log(`[agent ${user.userId}] rule ${rule.id}: ${(e as Error).message.split("\n")[0]}`);
          }
        }
        if (changed) await accounts.save(user);
      }
      return fired;
    },
  };
}
