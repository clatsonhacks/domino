#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChainForecast, ChainSpec } from "@domino/core";
import type { Address, Hex } from "viem";
import { STATUS } from "./abi.js";
import { fromUnits, fromWad, MarketsClient, toUnits } from "./client.js";
import { deployMarkets, loadDeployment } from "./deploy.js";
import { network as networkInfo, type MarketsNetwork } from "./networks.js";
import { describeState, eventMask, nodeOrder } from "./joint.js";

const HELP = `markets <command>

  deploy                                   deploy the test token and the market factory (OWNER_PRIVATE_KEY)
  create <chainId> [--b 10] [--fee-bps 100] [--source consensus|baseline]
                                           create a market for a registered chain, opening at the agents' forecast
  list                                     markets created by the factory
  status <market>                          prices, state and resolution
  quote <buy|sell> <market> <event> <shares>
  buy <market> <event> <shares>            event = comma-separated node ids, "!" negates: eth_up,!btc_up
  sell <market> <event> <shares>
  faucet                                   claim 1,000 tUSDC (once a day)
  resolve <market> <nodeId> <yes|no>       resolver only
  cancel <market>                          resolver only
  redeem <market> | refund <market> | claim <market>

Env: MARKETS_NETWORK (hedera-testnet, default | base-sepolia), MARKETS_KEY (default: the Hedera operator's ECDSA key
on Hedera, OWNER_PRIVATE_KEY on Base), MARKET_RESOLVER_ADDRESS, MARKETS_FEE_RECIPIENT, HEDERA_EVM_RPC_URL,
BASE_SEPOLIA_RPC_URL, DOMINO_DATA_DIR`;

const env = process.env;
const dataDir = env.DOMINO_DATA_DIR ?? ".domino";

async function chainSpec(chainId: string): Promise<{ spec: ChainSpec; forecast?: ChainForecast; baseline?: ChainForecast }> {
  const chains = JSON.parse(await readFile(join(dataDir, "chains.json"), "utf8")) as { chainId: string; spec: ChainSpec }[];
  const entry = chains.find((c) => c.chainId === chainId);
  if (!entry) throw new Error(`unknown chain ${chainId}`);
  let round: { consensus?: ChainForecast; baseline?: ChainForecast } | undefined;
  try {
    round = JSON.parse(await readFile(join(dataDir, "rounds", `${chainId}.json`), "utf8"));
  } catch {
    /* no round yet */
  }
  return { spec: entry.spec, forecast: round?.consensus, baseline: round?.baseline };
}

function parseEvent(spec: ChainSpec, expr: string): bigint {
  const order = nodeOrder(spec);
  const terms = expr.split(",").map((t) => {
    const neg = t.trim().startsWith("!");
    const id = t.trim().replace(/^!/, "");
    const node = order.findIndex((n) => n.id === id);
    if (node < 0) throw new Error(`unknown node "${id}" (nodes: ${order.map((n) => n.id).join(", ")})`);
    return { node, happened: !neg };
  });
  return eventMask(order.length, terms);
}

function flag(args: string[], name: string, fallback?: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help") return void console.log(HELP);
  const net = networkInfo(env.MARKETS_NETWORK);
  const hederaKey = env.HEDERA_OPERATOR_KEY && /^(0x)?[0-9a-fA-F]{64}$/.test(env.HEDERA_OPERATOR_KEY) ? `0x${env.HEDERA_OPERATOR_KEY.replace(/^0x/, "")}` : undefined;
  const key = (env.MARKETS_KEY ?? (net.id === "hedera-testnet" ? hederaKey : env.OWNER_PRIVATE_KEY)) as Hex | undefined;

  if (cmd === "deploy") {
    if (!key) throw new Error(net.id === "hedera-testnet" ? "set HEDERA_OPERATOR_KEY (ECDSA, hex) or MARKETS_KEY" : "set OWNER_PRIVATE_KEY");
    const d = await deployMarkets({ privateKey: key, network: net.id, log: (m) => console.log(m) });
    console.log(`\nwrote deployments/markets.${net.id}.json\nfactory ${d.factory}  ${net.address(d.factory)}\ntoken   ${d.collateral}  ${net.address(d.collateral)}`);
    return;
  }

  const dep = await loadDeployment(net.id as MarketsNetwork);
  const client = new MarketsClient({ network: net.id, factory: dep.factory, collateral: dep.collateral, privateKey: key });
  const market = (i = 0) => {
    const m = args[i];
    if (!m) throw new Error("missing market address");
    return m as Address;
  };
  const specOf = async (m: Address) => (await chainSpec((await client.view(m)).chainId)).spec;

  switch (cmd) {
    case "create": {
      const chainId = args[0];
      if (!chainId) throw new Error("usage: create <chainId>");
      const { spec, forecast, baseline } = await chainSpec(chainId);
      const source = flag(args, "source", forecast ? "consensus" : "baseline");
      const f = source === "baseline" ? baseline : forecast;
      if (!f) throw new Error(`no ${source} forecast for ${chainId} yet`);
      const resolver = (env.MARKET_RESOLVER_ADDRESS ?? client.account?.address) as Address;
      const feeRecipient = (env.MARKETS_FEE_RECIPIENT ?? (net.id === "base-sepolia" ? env.BLOX_ACCOUNT_ADDRESS : undefined) ?? client.account?.address) as Address;
      const r = await client.create({ spec, forecast: f, b: toUnits(Number(flag(args, "b", "10"))), resolver, feeRecipient, feeBps: Number(flag(args, "fee-bps", "100")) });
      console.log(`market ${r.market}  ${net.address(r.market)}\ntx ${net.tx(r.hash)}\nopening from the ${source} forecast; deposit ${fromUnits(r.deposit)} tUSDC (worst-case loss ${fromUnits(r.lossBound)})`);
      break;
    }
    case "list":
      for (const m of await client.list()) {
        const v = await client.view(m);
        console.log(`${m}  ${v.chainId}  ${v.status}`);
      }
      break;
    case "status": {
      const m = market();
      const v = await client.view(m);
      const spec = await specOf(m);
      const order = nodeOrder(spec);
      console.log(`${v.chainId}  [${v.status}]  b=${fromUnits(v.b)}  fee=${v.feeBps / 100}%  max maker loss=${fromUnits(v.lossBound)}`);
      order.forEach((n, i) => {
        const done = (v.resolvedMask >> i) & 1;
        console.log(`  ${n.id.padEnd(14)} P=${(fromWad(v.nodePrices[i]!) * 100).toFixed(1).padStart(5)}%  ${done ? ((v.outcomeMask >> i) & 1 ? "HAPPENED" : "did not happen") : "open"}   ${n.label}`);
      });
      v.statePrices.forEach((p, s) => {
        if (p > 0n) console.log(`    path ${s.toString(2).padStart(order.length, "0")} ${(fromWad(p) * 100).toFixed(1).padStart(5)}%  ${describeState(order, s)}`);
      });
      break;
    }
    case "quote": {
      const [side, m, ev, amt] = [args[0], market(1), args[2]!, args[3]!];
      const e = parseEvent(await specOf(m), ev);
      const shares = toUnits(Number(amt));
      if (side === "sell") {
        const q = await client.quoteSell(m, e, shares);
        console.log(`sell ${amt} shares of [${ev}] returns ${fromUnits(q.net)} tUSDC (fee ${fromUnits(q.fee)})`);
      } else {
        const q = await client.quoteBuy(m, e, shares);
        console.log(`buy ${amt} shares of [${ev}] costs ${fromUnits(q.total)} tUSDC (fee ${fromUnits(q.fee)}); pays ${amt} if it happens`);
      }
      break;
    }
    case "buy":
    case "sell": {
      const m = market();
      const e = parseEvent(await specOf(m), args[1]!);
      const shares = toUnits(Number(args[2]));
      const r = cmd === "buy" ? await client.buy(m, e, shares) : await client.sell(m, e, shares);
      console.log(`${cmd} done: ${r.hash}`);
      break;
    }
    case "faucet": {
      await client.ensureFunds(10n ** 18n).catch(() => {});
      console.log(`balance ${fromUnits(await client.balance(client.account!.address))} tUSDC`);
      break;
    }
    case "resolve": {
      const m = market();
      const order = nodeOrder(await specOf(m));
      const node = order.findIndex((n) => n.id === args[1]);
      if (node < 0) throw new Error(`unknown node ${args[1]}`);
      console.log(await client.resolveNode(m, node, args[2] === "yes"));
      break;
    }
    case "cancel":
      console.log(await client.cancel(market()));
      break;
    case "redeem":
      console.log(await client.redeem(market()));
      break;
    case "refund":
      console.log(await client.refund(market()));
      break;
    case "claim":
      console.log(await client.claimCreator(market()));
      break;
    default:
      throw new Error(`unknown command ${cmd}\n\n${HELP}`);
  }
  void STATUS;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
