#!/usr/bin/env node
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { AccountId, Client, ScheduleSignTransaction } from "@hiero-ledger/sdk";
import { makeClient, readTopic } from "@domino/hedera";
import { Book } from "./book.js";
import { hashscanUrl, killSwitchOn, limitsFromEnv, marketFromEnv, mirrorUrl, TraderEnv } from "./config.js";
import { createAgentKit, Executor, parsePrivateKey } from "./executor.js";
import { hcsSink } from "./messages.js";
import { Runner, type RoundInput } from "./run.js";
import { decodeSwap, hbarPriceUsd, MirrorQuoter, scheduleStatus, tokenAllowance } from "./saucerswap.js";

const HELP = `domino-trader <command>

  run --chain <id> --topic <0.0.x> --round <round.json> [--interval 60] [--once] [--live|--dry-run]
      Rebuild the chain's ledger from the mirror node, decide from the round's consensus,
      execute (or dry-run) on SaucerSwap, post a TradeMessage to the topic, repeat.
      Dry run is the default (TRADER_DRY_RUN=1): it quotes and builds but never sends.
  quote <buy|sell> <usd>     QuoterV2 quote for a trade of that size (read-only)
  schedule <scheduleId>      show a pending co-sign schedule and the swap it would run
  cosign <scheduleId> --yes  sign a pending schedule as the co-signer (CO_SIGNER_ACCOUNT_ID / CO_SIGNER_KEY)
  kill | unkill              create / remove the kill-switch file (TRADER_KILL_SWITCH_FILE)
`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help") return void console.log(HELP);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      chain: { type: "string" },
      topic: { type: "string" },
      round: { type: "string" },
      interval: { type: "string", default: "60" },
      once: { type: "boolean", default: false },
      live: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
    },
  });

  if (cmd === "kill" || cmd === "unkill") {
    const file = process.env.TRADER_KILL_SWITCH_FILE ?? ".domino/trader.kill";
    if (cmd === "kill") {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, new Date().toISOString());
    } else await rm(file, { force: true });
    return void console.log(`kill switch ${cmd === "kill" ? "ON" : "OFF"} (${file})`);
  }

  const env = TraderEnv.parse(process.env);
  const market = marketFromEnv(env);
  const mirror = mirrorUrl(env);
  const quoter = new MirrorQuoter(market, mirror);

  switch (cmd) {
    case "quote": {
      const side = positionals[0];
      const usd = Number(positionals[1]);
      if ((side !== "buy" && side !== "sell") || !(usd > 0)) throw new Error("usage: quote <buy|sell> <usd>");
      const price = await hbarPriceUsd(quoter, market);
      const amountIn = side === "buy" ? BigInt(Math.floor(usd * 10 ** market.usdcDecimals)) : BigInt(Math.floor((usd / price) * 1e8));
      const [i, o] = side === "buy" ? [market.usdcTokenId, market.whbarTokenId] : [market.whbarTokenId, market.usdcTokenId];
      const out = await quoter.quote(i, o, amountIn);
      console.log(`pool price 1 HBAR = ${price.toFixed(6)} USDC (${market.network}, fee ${market.poolFee / 1e4}%)`);
      console.log(`${side}: ${amountIn} of ${i} -> ${out} of ${o}`);
      return;
    }
    case "schedule": {
      const id = need(positionals[0], "scheduleId");
      await showSchedule(mirror, id, env.HEDERA_NETWORK);
      return;
    }
    case "cosign": {
      const id = need(positionals[0], "scheduleId");
      await showSchedule(mirror, id, env.HEDERA_NETWORK);
      if (!values.yes) return void console.log("\nre-run with --yes to sign as the co-signer");
      if (!env.CO_SIGNER_ACCOUNT_ID || !env.CO_SIGNER_KEY) throw new Error("set CO_SIGNER_ACCOUNT_ID and CO_SIGNER_KEY");
      const key = parsePrivateKey(env.CO_SIGNER_KEY);
      const client = env.HEDERA_NETWORK === "mainnet" ? Client.forMainnet() : Client.forTestnet();
      client.setOperator(AccountId.fromString(env.CO_SIGNER_ACCOUNT_ID), key);
      try {
        const resp = await new ScheduleSignTransaction().setScheduleId(id).execute(client);
        const receipt = await resp.getReceipt(client);
        console.log(`signed: ${receipt.status.toString()} ${hashscanUrl(env.HEDERA_NETWORK, "transaction", resp.transactionId.toString())}`);
      } finally {
        client.close();
      }
      return;
    }
    case "run": {
      const chainId = need(values.chain, "--chain");
      const topicId = need(values.topic, "--topic");
      const roundPath = need(values.round, "--round");
      const dryRun = values.live ? false : values["dry-run"] ? true : env.TRADER_DRY_RUN;
      const resolverAccountId = env.RESOLVER_ACCOUNT_ID ?? env.HEDERA_OPERATOR_ID;
      if (!resolverAccountId) throw new Error("set RESOLVER_ACCOUNT_ID (or HEDERA_OPERATOR_ID)");
      const baseLimits = limitsFromEnv(env);
      const limits = () => ({ ...baseLimits, killSwitch: killSwitchOn(env) });
      const traderKey = parsePrivateKey(env.TRADER_KEY);
      const book = await Book.load(env.TRADER_STATE_FILE);
      let runner: Runner | undefined;
      const { api, client } = createAgentKit({
        network: env.HEDERA_NETWORK,
        traderAccountId: env.TRADER_ACCOUNT_ID,
        traderKey,
        market,
        limits: baseLimits,
        vaultAccountId: env.TRADER_VAULT_ID,
        quoter,
        dryRun,
        swapDeadlineSec: env.TRADER_SWAP_DEADLINE_SEC,
        scheduleExpirySec: env.TRADER_SCHEDULE_EXPIRY_SEC,
        guardState: () => runner!.guardState(() => killSwitchOn(env))(),
      });
      // HCS decision messages go through @domino/hedera (submit/encode), paid by the trader account.
      const hcsClient = makeClient({ network: env.HEDERA_NETWORK, operatorId: env.TRADER_ACCOUNT_ID, operatorKey: env.TRADER_KEY });
      const log = (l: string) => console.log(`${new Date().toISOString()} ${l}`);
      const executor = new Executor({
        market,
        limits: baseLimits,
        dryRun,
        traderAccountId: env.TRADER_ACCOUNT_ID,
        vaultAccountId: env.TRADER_VAULT_ID,
        api,
        quoter,
        sink: hcsSink(hcsClient, topicId),
        allowance: (owner, token, spender) => tokenAllowance(mirror, owner, token, spender),
        log,
      });
      runner = new Runner({
        chainId,
        topicId,
        readRecords: (t) => readTopic(t, { mirrorUrl: mirror }),
        loadRound: async () => JSON.parse(await readFile(roundPath, "utf8")) as RoundInput,
        resolverAccountId,
        executor,
        hbarUsd: () => hbarPriceUsd(quoter, market),
        book,
        saveBook: (b) => b.save(env.TRADER_STATE_FILE),
        limits,
        scheduleStatus: (id) => scheduleStatus(mirror, id),
        log,
      });
      log(`trader ${env.TRADER_ACCOUNT_ID} on ${env.HEDERA_NETWORK} chain ${chainId} topic ${topicId} ${dryRun ? "DRY RUN" : "LIVE"}`);
      if (values.once) {
        const r = await runner.tick();
        console.log(JSON.stringify({ decision: r.decision, status: r.report?.status ?? r.skipped, message: r.report?.message }, null, 2));
        if (r.report?.txId) console.log(hashscanUrl(env.HEDERA_NETWORK, "transaction", r.report.txId));
        if (r.report?.scheduleId) console.log(hashscanUrl(env.HEDERA_NETWORK, "schedule", r.report.scheduleId));
        client.close();
        hcsClient.close();
        return;
      }
      runner.start(Number(values.interval) * 1000);
      const stop = () => {
        runner!.stop();
        client.close();
        hcsClient.close();
        process.exit(0);
      };
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
      return;
    }
    default:
      throw new Error(`unknown command ${cmd}\n\n${HELP}`);
  }
}

async function showSchedule(mirror: string, id: string, network: "testnet" | "mainnet") {
  const s = await scheduleStatus(mirror, id);
  console.log(`schedule ${id}: ${s.executed ? "EXECUTED" : s.deleted ? "DELETED" : s.expired ? "EXPIRED" : "PENDING"}, ${s.signatures} signature(s), expires ${s.expirationTime}`);
  console.log(hashscanUrl(network, "schedule", id));
  const res = await fetch(`${mirror}/api/v1/schedules/${id}`);
  const body = (await res.json()) as { transaction_body?: string; memo?: string; payer_account_id?: string };
  console.log(`memo: ${body.memo ?? ""}  payer: ${body.payer_account_id ?? ""}`);
  // The swap's calldata sits inside the scheduled ContractCall body; decode it if it is a router multicall.
  if (body.transaction_body) {
    const hex = Buffer.from(body.transaction_body, "base64").toString("hex");
    const at = hex.indexOf("ac9650d8"); // multicall(bytes[]) selector
    if (at >= 0) {
      try {
        const d = decodeSwap("0x" + hex.slice(at));
        console.log(`swap: amountIn ${d.amountIn} amountOutMinimum ${d.amountOutMinimum} deadline ${new Date(Number(d.deadline) * 1000).toISOString()} then ${d.tail}`);
      } catch {
        console.log("could not decode the router call; inspect it on HashScan before signing");
      }
    }
  }
}

function need(v: string | undefined, name: string): string {
  if (!v) throw new Error(`missing ${name}`);
  return v;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
