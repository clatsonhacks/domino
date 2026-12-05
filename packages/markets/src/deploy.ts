import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, type Address, type Chain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { network as networkInfo, type MarketsNetwork } from "./networks.js";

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
  txs: { collateral: Hex; factory: Hex };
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
  for (const n of ["hedera-testnet", "base-sepolia"] as MarketsNetwork[]) {
    try {
      out.push(await loadDeployment(n));
    } catch {
      /* not deployed there */
    }
  }
  return out;
}

/** Deploy the test token and the market factory (forge build first). */
export async function deployMarkets(opts: { privateKey: Hex; network?: MarketsNetwork; rpcUrl?: string; log?: (m: string) => void }): Promise<MarketsDeployment> {
  const net = networkInfo(opts.network);
  const chain: Chain = net.chain;
  const log = opts.log ?? (() => {});
  const account = privateKeyToAccount(opts.privateKey);
  const transport = http(opts.rpcUrl ?? net.rpcUrl);
  const pub = createPublicClient({ chain, transport });
  const wallet = createWalletClient({ account, chain, transport });

  const token = await artifact("TestUSDC", "TestUSDC");
  const tokenTx = await wallet.deployContract({ abi: token.abi as never, bytecode: token.bytecode, account, chain } as never);
  const tokenRx = await pub.waitForTransactionReceipt({ hash: tokenTx });
  if (tokenRx.status !== "success" || !tokenRx.contractAddress) throw new Error(`TestUSDC deploy failed: ${tokenTx}`);
  log(`TestUSDC ${tokenRx.contractAddress} (${tokenTx})`);

  const fac = await artifact("DominoMarket", "DominoMarketFactory");
  const facTx = await wallet.deployContract({ abi: fac.abi as never, bytecode: fac.bytecode, args: [tokenRx.contractAddress], account, chain } as never);
  const facRx = await pub.waitForTransactionReceipt({ hash: facTx });
  if (facRx.status !== "success" || !facRx.contractAddress) throw new Error(`factory deploy failed: ${facTx}`);
  log(`DominoMarketFactory ${facRx.contractAddress} (${facTx})`);

  const dep: MarketsDeployment = {
    key: net.id,
    network: chain.name,
    chainId: chain.id,
    collateral: tokenRx.contractAddress,
    collateralSymbol: "tUSDC",
    factory: facRx.contractAddress,
    deployer: account.address,
    txs: { collateral: tokenTx, factory: facTx },
    deployedAt: new Date().toISOString(),
  };
  await mkdir(DEPLOYMENTS_DIR, { recursive: true });
  await writeFile(deploymentFile(net.id), JSON.stringify(dep, null, 2) + "\n");
  return dep;
}
