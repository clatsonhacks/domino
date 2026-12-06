import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createPublicClient, createWalletClient, decodeFunctionResult, encodeFunctionData, http, keccak256, parseAbi, parseEventLogs, toHex, type Address, type Hex, type Log } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet } from "viem/chains";

/**
 * On-chain agent identity.
 *
 * - ERC-8004 (Trustless Agents): every Domino agent is an ERC-721 identity in the shared
 *   IdentityRegistry on Hedera testnet, registered from the agent's own key, so the agent owns
 *   it. Its agentURI is a registration file served by the Domino API.
 * - ERC-8004 reputation: each grade the grader posts on HCS (the agent's skill against the
 *   statistical baseline on a settled chain) is also recorded in the ReputationRegistry as
 *   feedback from the grader account, linking back to the HCS grade message.
 * - HCS-14: each agent gets a Universal Agent ID (uaid:aid), a deterministic SHA-384 hash of
 *   its canonical metadata, with uid = its ERC-8004 agent id.
 */

/** The ERC-8004 singletons on Hedera testnet (same addresses as on the other testnets). */
export const IDENTITY_REGISTRY: Address = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
export const REPUTATION_REGISTRY: Address = "0x8004B663056A597Dffe9eCcC1965A193B7388713";
export const HEDERA_TESTNET_CHAIN_ID = 296;
export const AGENT_REGISTRY = `eip155:${HEDERA_TESTNET_CHAIN_ID}:${IDENTITY_REGISTRY}`;
/** HCS-14 registry namespace for Domino's agents (documented in the README, as the standard asks). */
export const UAID_REGISTRY = "domino";
export const FEEDBACK_TAG = "forecast-skill";
/** Skill values are recorded with this many decimals (int128 value / 10^decimals). */
export const FEEDBACK_DECIMALS = 4;

export const identityAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);
export const reputationAbi = parseAbi([
  "function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)",
  "function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)",
]);

// ------------------------------------------------------------------ HCS-14

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export interface UaidInput {
  name: string;
  version: string;
  /** e.g. "mcp" */
  protocol: string;
  /** CAIP-10 account, e.g. hedera:testnet:0.0.123456 */
  nativeId: string;
  /** HCS-14 skill numbers */
  skills: number[];
  registry?: string;
}

/**
 * HCS-14 uaid:aid: Base58(SHA-384(canonical JSON)) over exactly registry, name, version,
 * protocol, nativeId and skills (strings trimmed, registry and protocol lowercased, skills
 * sorted ascending, keys in alphabetical order), then the parameters uid, registry, proto,
 * nativeId.
 */
export function uaid(input: UaidInput, uid: string | number = 0): string {
  const canonical = {
    name: input.name.trim(),
    nativeId: input.nativeId.trim(),
    protocol: input.protocol.trim().toLowerCase(),
    registry: (input.registry ?? UAID_REGISTRY).trim().toLowerCase(),
    skills: [...input.skills].sort((a, b) => a - b),
    version: input.version.trim(),
  };
  const id = base58(createHash("sha384").update(JSON.stringify(canonical), "utf8").digest());
  return `uaid:aid:${id};uid=${uid};registry=${canonical.registry};proto=${canonical.protocol};nativeId=${canonical.nativeId}`;
}

// ------------------------------------------------------------------ state

export interface AgentIdentity {
  /** "policy-hawk", "baseline", or "user-<userId>" for a user's trading agent. */
  key: string;
  name: string;
  description: string;
  role: "forecaster" | "baseline" | "trader";
  /** Hedera account (forecasters) or EVM address (trading agents). */
  hederaAccount?: string;
  owner: Address;
  agentId?: string;
  /** Hedera transaction id (0.0.x@s.n) or EVM transaction hash. */
  registerTx?: string;
  uaid?: string;
  registeredAt?: string;
  lastError?: string;
  /** When the last failed attempt was made (failed agents back off). */
  lastTriedAt?: string;
}

export interface FeedbackRecord {
  chainId: string;
  agentKey: string;
  agentId: string;
  value: number;
  tx: string;
  feedbackURI: string;
  at: string;
}

export interface IdentityState {
  agents: Record<string, AgentIdentity>;
  feedback: Record<string, FeedbackRecord>;
}

export class IdentityStore {
  constructor(readonly dir: string) {}
  private get file() {
    return join(this.dir, "identity.json");
  }
  async read(): Promise<IdentityState> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as IdentityState;
    } catch {
      return { agents: {}, feedback: {} };
    }
  }
  async write(s: IdentityState): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(s, null, 2));
    await rename(tmp, this.file);
  }
}

/** Raw 32-byte secp256k1 key from a 0x/64-hex key or a Hedera ECDSA DER key; undefined for ED25519. */
export function evmKey(k?: string): Hex | undefined {
  if (!k) return undefined;
  const s = k.replace(/^0x/, "");
  if (/^[0-9a-fA-F]{64}$/.test(s)) return `0x${s}`;
  if (/^3030020100300706052b8104000a04220420[0-9a-fA-F]{64}$/i.test(s)) return `0x${s.slice(-64)}`;
  return undefined;
}

// ------------------------------------------------------------------ registration file

export interface RegistrationLinks {
  /** Public base URL of the Domino API (serves the registration files). */
  apiBase: string;
  /** Public MCP endpoint. */
  mcp: string;
  /** Public web app. */
  web: string;
}

export const registrationUri = (links: RegistrationLinks, key: string) => `${links.apiBase}/api/identity/${key}/registration.json`;

/** The ERC-8004 registration file (type registration-v1) for one agent. */
export function registrationFile(a: AgentIdentity, links: RegistrationLinks) {
  const services: { name: string; endpoint: string; version?: string }[] = [
    { name: "web", endpoint: a.role === "trader" ? `${links.web}/portfolio` : `${links.web}/agents/${a.key}` },
    { name: "MCP", endpoint: links.mcp, version: "2025-06-18" },
  ];
  if (a.uaid) services.push({ name: "HCS-14", endpoint: a.uaid });
  if (a.hederaAccount) services.push({ name: "Hedera account", endpoint: a.hederaAccount });
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: a.name,
    description: a.description,
    image: `${links.web}/icon.svg`,
    services,
    x402Support: false,
    active: true,
    registrations: a.agentId ? [{ agentId: Number(a.agentId), agentRegistry: AGENT_REGISTRY }] : [],
    supportedTrust: ["reputation"],
  };
}

// ------------------------------------------------------------------ chain calls

const RPC = () => process.env.HEDERA_EVM_RPC_URL || "https://testnet.hashio.io/api";

function identityClients() {
  const transport = http(RPC(), { timeout: 60_000 });
  const pub = createPublicClient({ chain: hederaTestnet, transport });
  const wallet = (key: Hex) => createWalletClient({ account: privateKeyToAccount(key), chain: hederaTestnet, transport });
  return { pub, wallet };
}

/**
 * Who signs a registry call. "hedera": a Hedera account (its key may not map to an EVM address,
 * e.g. an account created with a key rather than an alias), sent as a native ContractExecute
 * signed and paid by that account, so msg.sender is that account's own EVM address. "evm": a
 * key whose address is the account (e.g. a user's agent account), sent over JSON-RPC.
 */
export type IdentitySigner = { kind: "hedera"; accountId: string; privateKey: string } | { kind: "evm"; key: Hex };

/** One registry call; returns the transaction id (Hedera "0.0.x@s.n" or an EVM hash) and the ABI return data. */
async function send(signer: IdentitySigner, to: Address, data: Hex, gas: number): Promise<{ tx: string; result: Hex; logs?: Log[] }> {
  if (signer.kind === "evm") {
    const { pub, wallet } = identityClients();
    const w = wallet(signer.key);
    const tx = await w.sendTransaction({ to, data, chain: hederaTestnet, account: w.account, gas: BigInt(gas) });
    const receipt = await pub.waitForTransactionReceipt({ hash: tx, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`reverted (${tx})`);
    // an EVM receipt has no return value: callers that need one read the event logs
    return { tx, result: "0x", logs: receipt.logs };
  }
  const { ContractExecuteTransaction, ContractId, Hbar } = await import("@hashgraph/sdk");
  const { makeClient } = await import("@domino/hedera");
  const client = makeClient({ network: "testnet", operatorId: signer.accountId, operatorKey: signer.privateKey });
  try {
    const resp = await new ContractExecuteTransaction()
      .setContractId(ContractId.fromEvmAddress(0, 0, to))
      .setGas(gas)
      .setFunctionParameters(Buffer.from(data.slice(2), "hex"))
      .setMaxTransactionFee(new Hbar(5))
      .execute(client);
    const record = await resp.getRecord(client);
    const bytes = record.contractFunctionResult?.bytes;
    return { tx: resp.transactionId.toString(), result: bytes ? (`0x${Buffer.from(bytes).toString("hex")}` as Hex) : "0x" };
  } finally {
    client.close();
  }
}

/** The long-zero EVM address of a Hedera account id ("0.0.11744083" → 0x…b33353). */
export function longZero(accountId: string): Address {
  const num = BigInt(accountId.split(".").pop()!);
  return `0x${num.toString(16).padStart(40, "0")}` as Address;
}

/** Register `agentURI` in the IdentityRegistry, signed by the agent itself. Returns the new agent id and its owner. */
export async function registerIdentity(signer: IdentitySigner, agentURI: string): Promise<{ agentId: bigint; tx: string; owner: Address }> {
  const data = encodeFunctionData({ abi: identityAbi, functionName: "register", args: [agentURI] });
  const r = await send(signer, IDENTITY_REGISTRY, data, 600_000);
  let agentId: bigint;
  if (signer.kind === "hedera") {
    agentId = decodeFunctionResult({ abi: identityAbi, functionName: "register", data: r.result });
  } else {
    const ev = parseEventLogs({ abi: identityAbi, logs: r.logs ?? [], eventName: "Registered" }).find((l) => l.address.toLowerCase() === IDENTITY_REGISTRY.toLowerCase());
    if (!ev) throw new Error(`no Registered event in ${r.tx}`);
    agentId = ev.args.agentId;
  }
  // The registration is done once the transaction confirms: never let the owner lookup fail it,
  // or the caller would register the same agent again. The JSON-RPC relay can lag the consensus
  // node by a few seconds, so ownerOf may revert right after; fall back to the signer's address.
  let owner: Address = signer.kind === "evm" ? privateKeyToAccount(signer.key).address : longZero(signer.accountId);
  for (let i = 0; i < 3; i++) {
    try {
      owner = await identityClients().pub.readContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: "ownerOf", args: [agentId] });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  return { agentId, tx: r.tx, owner };
}

/** Feedback from the grader on `agentId` (the grader owns none of the agents, as ERC-8004 requires). */
export async function giveFeedback(signer: IdentitySigner, f: { agentId: bigint; value: number; tag2: string; feedbackURI: string; feedbackHash: Hex }): Promise<string> {
  const scaled = BigInt(Math.round(f.value * 10 ** FEEDBACK_DECIMALS));
  const data = encodeFunctionData({ abi: reputationAbi, functionName: "giveFeedback", args: [f.agentId, scaled, FEEDBACK_DECIMALS, FEEDBACK_TAG, f.tag2, "", f.feedbackURI, f.feedbackHash] });
  return (await send(signer, REPUTATION_REGISTRY, data, 500_000)).tx;
}

/** The grader's recorded reputation for an agent: count and average skill. */
export async function reputationSummary(agentId: bigint, clients: Address[]): Promise<{ count: number; average: number }> {
  const { pub } = identityClients();
  const [count, value, decimals] = await pub.readContract({ address: REPUTATION_REGISTRY, abi: reputationAbi, functionName: "getSummary", args: [agentId, clients, FEEDBACK_TAG, ""] });
  return { count: Number(count), average: Number(value) / 10 ** decimals };
}

export const gradeHash = (message: unknown): Hex => keccak256(toHex(JSON.stringify(message)));

// ------------------------------------------------------------------ sync (daemon)

export interface IdentitySyncDeps {
  store: IdentityStore;
  links: RegistrationLinks;
  /** Forecasters (and the baseline) with their Hedera account and signing key. */
  forecasters: { key: string; name: string; description: string; role: "forecaster" | "baseline"; hederaAccount: string; privateKey: string }[];
  /** Users' trading agents (own EVM key, funded with HBAR on creation). */
  traders?: () => Promise<{ userId: string; name?: string | null; purpose?: string | null; address: string; privateKey: Hex }[]>;
  /** The grader's Hedera account: gives the reputation feedback (it owns none of the agents). */
  grader?: { accountId: string; privateKey: string };
  /** Grades posted on HCS: chain, topic, the agent graded, the message and its sequence number. */
  postedGrades: () => Promise<{ chainId: string; topicId: string; agentId: string; seq: number; message: unknown; skill: number }[]>;
  mirrorBase?: string;
  log?: (m: string) => void;
}

const MAX_PER_PASS = 6;
/** Wait this long after a failed registration before trying that agent again. */
const RETRY_MS = 15 * 60_000;
const REGISTERED_TOPIC = keccak256(toHex("Registered(uint256,string,address)"));

/**
 * The first ERC-8004 identity `owner` registered in the last week, read from the registry's
 * Registered events on the mirror node (which filters by topic only within a time range).
 */
export async function findRegistration(mirror: string, owner: Address, fetchImpl: typeof fetch = fetch): Promise<{ agentId: bigint; tx: string; owner: Address } | null> {
  const now = Math.floor(Date.now() / 1000);
  const topic2 = `0x${owner.slice(2).toLowerCase().padStart(64, "0")}`;
  const url = `${mirror}/api/v1/contracts/${IDENTITY_REGISTRY}/results/logs?topic0=${REGISTERED_TOPIC}&topic2=${topic2}&timestamp=gte:${now - 7 * 86400 + 60}&timestamp=lte:${now}&order=asc&limit=1`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`mirror node: HTTP ${res.status}`);
  const log = ((await res.json()) as { logs?: { topics: string[]; transaction_hash: string }[] }).logs?.[0];
  return log ? { agentId: BigInt(log.topics[1]!), tx: log.transaction_hash, owner } : null;
}

/**
 * One pass: register agents that have no ERC-8004 identity yet (from their own keys), then
 * record reputation feedback for grades that have been posted but not yet recorded. Each pass
 * does a bounded amount of work; errors are kept on the agent and retried on a later pass.
 */
export async function syncIdentities(d: IdentitySyncDeps): Promise<{ registered: number; feedback: number }> {
  const log = d.log ?? (() => {});
  const s = await d.store.read();
  let registered = 0;
  let feedback = 0;
  const mirror = (d.mirrorBase ?? "https://testnet.mirrornode.hedera.com").replace(/\/$/, "");

  // Forecasters sign as their own Hedera accounts (the same accounts that sign their HCS commits).
  const wanted: (AgentIdentity & { signer: IdentitySigner })[] = d.forecasters.map((f) => ({
    key: f.key,
    name: f.name,
    description: f.description,
    role: f.role,
    hederaAccount: `hedera:testnet:${f.hederaAccount}`,
    owner: "0x0000000000000000000000000000000000000000",
    signer: { kind: "hedera", accountId: f.hederaAccount, privateKey: f.privateKey },
  }));
  for (const t of (await d.traders?.()) ?? []) {
    wanted.push({
      key: `user-${t.userId}`,
      name: t.name || `Domino agent ${t.userId.slice(0, 6)}`,
      description: t.purpose || "A trading agent on Domino: buys and sells shares in chains of linked events on Hedera, inside the limits its owner set, and logs every action on Hedera.",
      role: "trader",
      hederaAccount: `eip155:${HEDERA_TESTNET_CHAIN_ID}:${t.address}`,
      owner: t.address as Address,
      signer: { kind: "evm", key: t.privateKey },
    });
  }

  for (const w of wanted) {
    const cur = s.agents[w.key];
    // keep name and description current (the registration file is served live from this state)
    if (cur) {
      if (cur.name !== w.name || cur.description !== w.description) {
        s.agents[w.key] = { ...cur, name: w.name, description: w.description };
        await d.store.write(s);
      }
      if (cur.agentId) continue;
    }
    if (registered >= MAX_PER_PASS) continue;
    // a failed attempt (e.g. an unfunded wallet) waits before the next try
    if (cur?.lastTriedAt && Date.now() - Date.parse(cur.lastTriedAt) < RETRY_MS) continue;
    const { signer, ...base } = w;
    try {
      // Idempotent: if this signer already holds an identity (a restart between the transaction
      // and the state write), adopt its first one instead of minting another.
      const ownerAddr = signer.kind === "evm" ? privateKeyToAccount(signer.key).address : longZero(signer.accountId);
      const r = (await findRegistration(mirror, ownerAddr)) ?? (await registerIdentity(signer, registrationUri(d.links, w.key)));
      const id = r.agentId.toString();
      const skills = w.role === "trader" ? [17, 21, 33] : [0, 7, 33];
      s.agents[w.key] = {
        ...base,
        owner: r.owner,
        agentId: id,
        registerTx: r.tx,
        registeredAt: new Date().toISOString(),
        uaid: uaid({ name: w.name, version: "1.0.0", protocol: "mcp", nativeId: w.hederaAccount!, skills }, id),
      };
      registered++;
      log(`ERC-8004: ${w.key} registered as agent #${id} (${r.tx})`);
    } catch (e) {
      s.agents[w.key] = { ...base, lastError: (e as Error).message.split(/\r?\n/)[0]!.slice(0, 300), lastTriedAt: new Date().toISOString() };
      log(`ERC-8004: ${w.key} not registered: ${s.agents[w.key]!.lastError}`);
    }
    await d.store.write(s);
  }

  if (d.grader) {
    const grader: IdentitySigner = { kind: "hedera", ...d.grader };
    for (const g of await d.postedGrades()) {
      if (feedback >= MAX_PER_PASS) break;
      const k = `${g.chainId}:${g.agentId}`;
      if (s.feedback[k]) continue;
      const agent = s.agents[g.agentId];
      if (!agent?.agentId) continue;
      const feedbackURI = `${mirror}/api/v1/topics/${g.topicId}/messages/${g.seq}`;
      try {
        const tx = await giveFeedback(grader, { agentId: BigInt(agent.agentId), value: g.skill, tag2: g.chainId, feedbackURI, feedbackHash: gradeHash(g.message) });
        s.feedback[k] = { chainId: g.chainId, agentKey: g.agentId, agentId: agent.agentId, value: g.skill, tx, feedbackURI, at: new Date().toISOString() };
        feedback++;
        log(`ERC-8004: reputation for ${g.agentId} on ${g.chainId}: skill ${g.skill.toFixed(4)} (${tx})`);
        await d.store.write(s);
      } catch (e) {
        log(`ERC-8004: feedback for ${k} failed: ${(e as Error).message.split(/\r?\n/)[0]}`);
        break;
      }
    }
  }
  return { registered, feedback };
}
