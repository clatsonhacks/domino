import { erc20Abi, loadDeployments, MarketsClient, toUnits, type MarketsNetwork } from "@domino/markets";
import { createPublicClient, createWalletClient, http, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet } from "viem/chains";
import type { Domino } from "../domino.js";
import type { MarketOps } from "../marketops.js";
import type { DataStore } from "../store.js";
import { AccountStore, fmt, type AgentAccount } from "./accounts.js";
import type { ToolContext, TradingPort } from "./tools.js";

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
  /** Fire stop-loss / take-profit rules whose trigger has been reached. */
  runRules(): Promise<number>;
}

export async function createAgentRuntime(deps: { ops: MarketOps; store: DataStore; domino: Domino; dataDir: string; log?: (m: string) => void }): Promise<AgentRuntime> {
  const log = deps.log ?? (() => {});
  const accounts = new AccountStore(deps.dataDir);
  const deployments = new Map((await loadDeployments()).map((d) => [d.key ?? "base-sepolia", d]));
  const client = (network: MarketsNetwork, key?: Hex): MarketsClient => {
    const d = deployments.get(network);
    if (!d) throw new Error(`no market deployment on ${network}`);
    return new MarketsClient({ network, factory: d.factory, collateral: d.collateral, privateKey: key });
  };

  const context = (user?: AgentAccount): ToolContext => ({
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
        funding = `${START_HBAR} HBAR for gas and ${usdc} from the operator; send USDC to ${account.address} to trade bigger`;
      }
      log(`agent account ${account.userId} created at ${account.address} (${funding})`);
      return { account, apiKey, funding };
    },

    async runRules() {
      let fired = 0;
      const listings = await deps.ops.list();
      for (const user of await accounts.list()) {
        let changed = false;
        for (const rule of user.rules) {
          if (rule.firedAt) continue;
          const m = listings.find((x) => x.address.toLowerCase() === rule.market.toLowerCase());
          if (!m || !m.chain) continue;
          if (m.view.status !== "Open") {
            rule.firedAt = new Date().toISOString();
            rule.result = `market ${m.view.status.toLowerCase()}; rule retired`;
            changed = true;
            continue;
          }
          try {
            const t = client(m.network, user.privateKey);
            const mask = BigInt(rule.mask);
            const price = Number(await t.eventPrice(m.address as Address, mask)) / 1e18;
            const hit = rule.kind === "stop_loss" ? price <= rule.price : price >= rule.price;
            if (!hit) continue;
            // sellable = the smallest holding across the event's still-possible paths
            const held = await t.positions(m.address as Address, user.address, m.chain.nodes.length);
            let min: bigint | undefined;
            for (let s = 0; s < 2 ** m.chain.nodes.length; s++) {
              if (!((mask >> BigInt(s)) & 1n) || !((m.view.alive >> BigInt(s)) & 1n)) continue;
              const h = held.find((p) => p.state === s)?.shares ?? 0n;
              min = min === undefined || h < min ? h : min;
            }
            const amount = [BigInt(rule.shares), min ?? 0n].reduce((a, b) => (a < b ? a : b));
            rule.firedAt = new Date().toISOString();
            changed = true;
            if (amount <= 0n) {
              rule.result = "triggered, but no shares left to sell";
              continue;
            }
            const r = await t.sell(m.address as Address, mask, amount, 300);
            rule.result = `sold ${fmt(amount)} shares at ${(price * 100).toFixed(1)}% for ${fmt(r.quote.net)} USDC`;
            fired++;
            await deps.domino
              .postAction(m.chain.chainId, {
                type: "action",
                user: user.userId,
                tool: rule.kind,
                chainId: m.chain.chainId,
                network: m.network,
                market: m.address,
                summary: `${rule.kind.replace("_", "-")} fired: ${rule.result}`,
                txHash: r.hash,
                amountUnits: r.quote.net.toString(),
              })
              .catch(() => {});
            log(`[agent ${user.userId}] ${rule.kind} ${rule.id}: ${rule.result}`);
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
