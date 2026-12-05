#!/usr/bin/env node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bootstrap, governCaps, governPayees } from "./bootstrap.js";
import { addressOf } from "./chain.js";
import { explorerAddress, explorerTx, loadTreasuryEnv } from "./config.js";
import { describeState } from "./preflight.js";
import { collectStatusUpdates } from "./relayer.js";
import { openTreasury } from "./open.js";
import { erc20Abi } from "./vault.js";

const USAGE = `domino treasury (Bloxchain governed Account on Base Sepolia)

  bootstrap                          mint Account, deploy vault, guard + role config, register PAYEES
  status [--json]                    Account roles/allowlist, vault caps/balance, every payout request
  request <payee> <units> <topic> <seq> [--force]
                                     delayed-path payout request (preflight first; --force skips the gate)
  approve-ready [--cancel-doomed]    approve requests whose timelock has elapsed (approver key)
  cancel <txId> [--as settler]       cancel a pending request (approver by default)
  sync                               print PayoutMessages for requests whose status changed
  register-payee <addr...>           owner governance: add payees
  remove-payee <addr...>             owner governance: remove payees
  set-caps <perPayoutUnits> <epochUnits>
  fund <units>                       transfer USDC from the settler wallet to the vault
  demo-allowed [payee] [units]       request a payout to a registered payee (synthetic grade)
  demo-rejected [scenario] [txId]    scenarios: unregistered | over-cap | early-approve <txId> | no-role

Env: see packages/treasury/.env.example. Amounts are USDC base units (6 decimals).`;

function loadDotEnv() {
  for (const p of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")]) {
    if (existsSync(p)) {
      process.loadEnvFile(p);
      return p;
    }
  }
  return undefined;
}

const flag = (args: string[], name: string) => args.includes(name);
const positional = (args: string[]) => args.filter((a) => !a.startsWith("--"));
const addr = (v: string | undefined, what: string): Address => {
  if (!v || !isAddress(v, { strict: false })) throw new Error(`expected ${what} address, got ${v ?? "nothing"}`);
  return getAddress(v);
};
const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const usdc = (units: bigint) => `${(Number(units) / 1e6).toFixed(6)} USDC`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help") {
    console.log(USAGE);
    return;
  }
  loadDotEnv();
  const env = loadTreasuryEnv();
  const args = positional(rest);

  switch (cmd) {
    case "bootstrap": {
      await bootstrap(env);
      return;
    }
    case "status": {
      const t = await openTreasury(env);
      const s = await t.client.status();
      if (flag(rest, "--json")) {
        console.log(json(s));
        return;
      }
      console.log(`Account ${s.account.address}  (timelock ${s.account.timelockSec}s)  ${explorerAddress(s.account.address)}`);
      for (const r of s.account.roles) console.log(`  role ${r.role.padEnd(24)} ${r.holder}`);
      for (const a of s.account.allowlist) console.log(`  allow ${a.signature.padEnd(40)} -> ${a.target}`);
      console.log(`Vault ${s.vault.address}  ${explorerAddress(s.vault.address)}`);
      console.log(`  balance ${usdc(BigInt(s.vault.balanceUnits))}, per-payout cap ${usdc(BigInt(s.vault.perPayoutCapUnits))}, epoch ${usdc(BigInt(s.vault.epochSpentUnits))} / ${usdc(BigInt(s.vault.epochCapUnits))} (resets ${s.vault.epochEndsAt})`);
      console.log(`  payees: ${s.vault.payees.map((p) => p.address + (p.agentId ? ` (${p.agentId})` : "")).join(", ") || "(none known; set PAYEES)"}`);
      const views = await t.client.listRequests();
      console.log(`Requests (${views.length}):`);
      for (const v of views) {
        console.log(`  #${v.txId} ${usdc(v.call.amountUnits)} -> ${v.call.payee} grade ${v.call.hcsTopicId}/${v.call.gradeSeq}: ${describeState(v)}`);
        if (v.approveTxHash) console.log(`      ${explorerTx(v.approveTxHash)}`);
      }
      return;
    }
    case "request": {
      const [payee, units, topic, seq] = args;
      if (!units || !topic || !seq) throw new Error("usage: request <payee> <units> <topic> <seq> [--force]");
      const t = await openTreasury(env);
      const res = await t.client.requestPayout(
        { payee: addr(payee, "payee"), amountUnits: BigInt(units), hcsTopicId: topic, gradeSeq: BigInt(seq) },
        { force: flag(rest, "--force") },
      );
      printRequest(res);
      return;
    }
    case "approve-ready": {
      const t = await openTreasury(env);
      const items = await t.client.approveReady({ cancelDoomed: flag(rest, "--cancel-doomed") });
      if (!items.length) console.log("Nothing ready: no pending request has passed its release time.");
      for (const i of items) {
        if (i.action === "approved") {
          const verdict = i.status === "COMPLETED" ? "ALLOWED - paid" : i.status === "FAILED" ? `REJECTED on-chain by the vault: ${i.reason}` : `${i.status} ${i.reason ?? ""}`;
          console.log(`#${i.txId} ${usdc(i.call.amountUnits)} -> ${i.call.payee}: ${verdict}\n    ${explorerTx(i.hash)}`);
        } else if (i.action === "cancelled") {
          console.log(`#${i.txId} cancelled (${i.reason})\n    ${explorerTx(i.hash)}`);
        } else {
          console.log(`#${i.txId} error: ${i.error}`);
        }
      }
      return;
    }
    case "cancel": {
      const [id] = args;
      if (!id) throw new Error("usage: cancel <txId> [--as settler]");
      const t = await openTreasury(env);
      const as = rest.includes("settler") ? "settler" : "approver";
      const sent = await t.client.cancel(BigInt(id), as);
      console.log(`Cancelled #${id}: ${explorerTx(sent.hash)}`);
      return;
    }
    case "sync": {
      const t = await openTreasury(env);
      console.log(json(await collectStatusUpdates(t.client)));
      return;
    }
    case "register-payee":
    case "remove-payee": {
      if (!args.length) throw new Error(`usage: ${cmd} <addr...>`);
      await governPayees(env, args.map((a) => addr(a, "payee")), cmd === "register-payee");
      return;
    }
    case "set-caps": {
      const [per, epoch] = args;
      if (!per || !epoch) throw new Error("usage: set-caps <perPayoutUnits> <epochUnits>");
      await governCaps(env, BigInt(per), BigInt(epoch));
      return;
    }
    case "fund": {
      const [units] = args;
      if (!units) throw new Error("usage: fund <units>");
      const t = await openTreasury(env);
      const hash = await t.clients.settler.writeContract({
        address: env.USDC_ADDRESS,
        abi: erc20Abi,
        functionName: "transfer",
        args: [t.chain.vault, BigInt(units)],
        account: t.clients.settler.account!,
        chain: t.clients.chain,
      });
      await t.clients.publicClient.waitForTransactionReceipt({ hash });
      console.log(`Sent ${usdc(BigInt(units))} to the vault: ${explorerTx(hash)}`);
      return;
    }
    case "demo-allowed": {
      const t = await openTreasury(env);
      const payee = args[0] ? addr(args[0], "payee") : env.PAYEES[0];
      if (!payee) throw new Error("demo-allowed needs a registered payee (argument or PAYEES)");
      const units = BigInt(args[1] ?? "1000000");
      const seq = BigInt(Math.floor(Date.now() / 1000));
      console.log(`ALLOWED path: payout ${usdc(units)} to registered payee ${payee} for grade demo/${seq}`);
      const res = await t.client.requestPayout({ payee, amountUnits: units, hcsTopicId: "demo", gradeSeq: seq });
      printRequest(res);
      if (res.status === "requested") {
        console.log("Held in the timelock. After the release time run `approve-ready` (approver key) to execute it.");
        console.log("Approving early reverts on-chain: try `demo-rejected early-approve " + (res.txId ?? "<txId>") + "`.");
      }
      return;
    }
    case "demo-rejected": {
      const t = await openTreasury(env);
      const scenario = args[0] ?? "unregistered";
      const seq = BigInt(Math.floor(Date.now() / 1000));
      if (scenario === "unregistered" || scenario === "over-cap") {
        const vault = await t.client.vaultState();
        let payee: Address;
        let units: bigint;
        if (scenario === "unregistered") {
          payee = privateKeyToAccount(`0x${"7".repeat(64)}`).address; // a fixed address nobody registered
          units = 1_000_000n;
        } else {
          payee = env.PAYEES[0] ?? addr(args[1], "payee");
          units = vault.perPayoutCap + 1n;
        }
        const check = await t.client.check({ payee, amountUnits: units, hcsTopicId: "demo-rejected", gradeSeq: seq });
        console.log(`Preflight would reject: ${check.rejections.map((r) => r.code).join(", ") || "(nothing)"}`);
        console.log("Forcing the request so the governed Account records it and the VAULT rejects it on-chain at approval.");
        const res = await t.client.requestPayout({ payee, amountUnits: units, hcsTopicId: "demo-rejected", gradeSeq: seq }, { force: true });
        printRequest(res);
        console.log("After the timelock, `approve-ready` executes it: the record ends FAILED with the vault's revert reason.");
        return;
      }
      if (scenario === "early-approve") {
        const id = args[1];
        if (!id) throw new Error("usage: demo-rejected early-approve <txId>");
        console.log(`Approving #${id} before its release time (sent without simulation so the revert lands on-chain)...`);
        const out = await t.chain.approve(BigInt(id), { skipSimulation: true });
        console.log(`${out.reason ?? out.status}\n    ${explorerTx(out.hash)}`);
        return;
      }
      if (scenario === "no-role") {
        console.log(`Approver ${addressOf(t.clients.approver)} (no requester role) tries to request a payout...`);
        try {
          await t.chain.requestPayout(
            { payee: env.PAYEES[0] ?? addressOf(t.clients.approver), amountUnits: 1_000_000n, hcsTopicId: "demo-no-role", gradeSeq: seq },
            { skipSimulation: true, from: "approver" },
          );
          console.log("Unexpected: request accepted");
        } catch (e) {
          console.log(`REJECTED on-chain: ${(e as Error).message}`);
        }
        return;
      }
      throw new Error(`unknown scenario ${scenario}`);
    }
    default:
      console.log(USAGE);
      process.exitCode = 1;
  }
}

function printRequest(res: Awaited<ReturnType<import("./client.js").TreasuryClient["requestPayout"]>>) {
  for (const w of res.preflight.warnings) console.log(`  warning ${w.code}: ${w.detail}`);
  if (res.status === "rejected") {
    console.log(`REJECTED before spending gas: ${res.reason}`);
    return;
  }
  console.log(`Requested (Account tx #${res.txId ?? "?"}): ${explorerTx(res.hash)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
