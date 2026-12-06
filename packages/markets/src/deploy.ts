import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, zeroAddress, type Address, type Chain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { network as networkInfo, type MarketsNetwork } from "./networks.js";
import { USDC_ADDRESS } from "./client.js";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "../../../contracts/out");
const DEPLOYMENTS_DIR = resolve(here, "../../../deployments");
export const deploymentFile = (network: MarketsNetwork) => resolve(DEPLOYMENTS_DIR, `markets.${network}.json`);

export interface MarketsDeployment {
  /** Network key (hedera-testnet | base-sepolia). Older files only have the chain name. */
  key?: MarketsNetwork;
  network: string;
  chainId: number;
  collateral: Address;
  collateralSymbol: string;
  factory: Address;
  deployer: Address;
  txs: { collateral?: Hex; factory: Hex };
  deployedAt: string;
}

async function artifact(file: string, name: string): Promise<{ abi: unknown[]; bytecode: Hex }> {
  const j = JSON.parse(await readFile(resolve(OUT, `${file}.sol/${name}.json`), "utf8")) as { abi: unknown[]; bytecode: { object: Hex } };
  return { abi: j.abi, bytecode: j.bytecode.object };
}

export async function loadDeployment(network: MarketsNetwork = "hedera-testnet"): Promise<MarketsDeployment> {
  const path = deploymentFile(network);
  try {
    return { key: network, ...(JSON.parse(await readFile(path, "utf8")) as MarketsDeployment) };
  } catch {
    throw new Error(`no ${network} deployment at ${path}; run \`markets deploy\` first`);
  }
}

/** Every network with a deployment file. */
export async function loadDeployments(): Promise<MarketsDeployment[]> {
  const out: MarketsDeployment[] = [];
  for (const n of ["hedera-testnet", "hedera-tusdc", "base-sepolia"] as MarketsNetwork[]) {
    try {
      out.push(await loadDeployment(n));
    } catch {
      /* not deployed there */
    }
  }
  return out;
}

/**
 * Deploy the market factory (forge build first). On Hedera the collateral is Circle's USDC (an HTS
 * token used through its ERC-20 facade); each market associates itself with it when created.
 * `collateral: "native"` deploys an HBAR-paid factory instead.
 */
export async function deployMarkets(opts: { privateKey: Hex; network?: MarketsNetwork; rpcUrl?: string; collateral?: Address | "native"; symbol?: string; log?: (m: string) => void }): Promise<MarketsDeployment> {
  const net = networkInfo(opts.network);
  const chain: Chain = net.chain;
  const log = opts.log ?? (() => {});
  const account = privateKeyToAccount(opts.privateKey);
  const transport = http(opts.rpcUrl ?? net.rpcUrl);
  const pub = createPublicClient({ chain, transport });
  const wallet = createWalletClient({ account, chain, transport });

  const native = opts.collateral === "native";
  const collateral: Address = native ? zeroAddress : ((opts.collateral as Address | undefined) ?? (net.id === "hedera-testnet" ? USDC_ADDRESS["hedera-testnet"] : zeroAddress));
  if (!native && collateral === zeroAddress) throw new Error(`no USDC address known for ${net.id}; pass one`);
  const symbol = native ? chain.nativeCurrency.symbol : (opts.symbol ?? "USDC");

  const fac = await artifact("DominoMarket", "DominoMarketFactory");
  const facTx = await wallet.deployContract({ abi: fac.abi as never, bytecode: fac.bytecode, args: [collateral], account, chain } as never);
  const facRx = await pub.waitForTransactionReceipt({ hash: facTx });
  if (facRx.status !== "success" || !facRx.contractAddress) throw new Error(`factory deploy failed: ${facTx}`);
  log(`DominoMarketFactory ${facRx.contractAddress} (${facTx}), pays in ${symbol} ${native ? "" : collateral}`);

  const dep: MarketsDeployment = {
    key: net.id,
    network: chain.name,
    chainId: chain.id,
    collateral,
    collateralSymbol: symbol,
    factory: facRx.contractAddress,
    deployer: account.address,
    txs: { factory: facTx },
    deployedAt: new Date().toISOString(),
  };
  await mkdir(DEPLOYMENTS_DIR, { recursive: true });
  await writeFile(deploymentFile(net.id), JSON.stringify(dep, null, 2) + "\n");
  return dep;
}
