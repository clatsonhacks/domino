import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ActionMessage } from "@domino/hedera";
import type { MarketView } from "@domino/markets";
import { AccountStore, callTool, checkTrade, toolSchemas, type MarketListing, type ToolContext, type TradingPort } from "../src/index.js";

const M = "0x00000000000000000000000000000000000000aa" as const;
const WAD = 10n ** 18n;
const view = { status: "Open", chainId: "c1", nodeCount: 2, nodePrices: [WAD / 4n, WAD / 5n], statePrices: [WAD / 2n, WAD / 4n, WAD / 8n, WAD / 8n], resolvedMask: 0, outcomeMask: 0, alive: 15n, b: 10_000_000n, feeBps: 100, lossBound: 30_000_000n } as unknown as MarketView;
const listing: MarketListing = {
  network: "hedera-testnet",
  address: M,
  url: "https://hashscan.io/testnet/contract/x",
  view,
  chain: { chainId: "c1", title: "BTC → ETH", topicId: "0.0.1", nodes: [{ id: "btc_down", label: "BTC down" }, { id: "eth_down", label: "ETH down" }] },
};

async function setup(costUnits = 2_000_000n) {
  const accounts = new AccountStore(await mkdtemp(join(tmpdir(), "agent-")));
  const { account, apiKey } = await accounts.create("test", { perTradeUnits: "5000000", dailyUnits: "8000000" });
  const sent: string[] = [];
  const logged: ActionMessage[] = [];
  const port: TradingPort = {
    view: async () => view,
    eventPrice: async () => WAD / 5n,
    quoteBuy: async () => ({ cost: costUnits, fee: 0n, total: costUnits }),
    quoteSell: async () => ({ proceeds: 1_000_000n, fee: 0n, net: 1_000_000n }),
    buy: async (_m, mask, amount) => (sent.push(`buy ${mask} ${amount}`), { hash: `0x${"11".repeat(32)}` as const, quote: { total: costUnits } }),
    sell: async (_m, mask, amount) => (sent.push(`sell ${mask} ${amount}`), { hash: `0x${"22".repeat(32)}` as const, quote: { net: 1_000_000n } }),
    positions: async () => [],
    balance: async () => 1_000_000_000n,
    ensureFunds: async () => {},
    redeem: async () => `0x${"33".repeat(32)}` as const,
    refund: async () => `0x${"44".repeat(32)}` as const,
  };
  const ctx = (withUser = true): ToolContext => ({
    ops: { list: async () => [listing], draft: async () => { throw new Error("no"); }, launch: async () => { throw new Error("no"); } },
    store: { round: async () => undefined } as never,
    accounts,
    user: withUser ? account : undefined,
    trading: () => port,
    reader: () => port,
    collateral: () => "0x00000000000000000000000000000000000000cc",
    postAction: async (_c, msg) => void logged.push(msg),
  });
  return { accounts, account, apiKey, sent, logged, ctx };
}

describe("agent accounts", () => {
  it("API key is shown once and only its hash is stored", async () => {
    const { accounts, account, apiKey } = await setup();
    expect(apiKey).toMatch(/^dmn_[0-9a-f]{48}$/);
    expect(JSON.stringify(account)).not.toContain(apiKey);
    expect((await accounts.byApiKey(apiKey))?.userId).toBe(account.userId);
    expect(await accounts.byApiKey("dmn_wrong")).toBeUndefined();
  });

  it("limits: per trade, per day, allowlist, kill switch, and the daily reset", async () => {
    const { account } = await setup();
    const d1 = new Date("2026-12-05T10:00:00Z");
    expect(checkTrade(account, M, 6_000_000n, d1)).toMatch(/per-trade limit/);
    expect(checkTrade(account, M, 5_000_000n, d1)).toBeUndefined();
    account.usage.spentUnits = "5000000";
    expect(checkTrade(account, M, 4_000_000n, d1)).toMatch(/daily limit/);
    expect(checkTrade(account, M, 4_000_000n, new Date("2026-12-06T00:01:00Z"))).toBeUndefined(); // new day
    account.limits.allowedMarkets = ["0x00000000000000000000000000000000000000bb"];
    expect(checkTrade(account, M, 1n)).toMatch(/allowed list/);
    account.limits.allowedMarkets = undefined;
    account.limits.killed = true;
    expect(checkTrade(account, M, 1n)).toMatch(/kill switch/);
  });
});

describe("USDC units", () => {
  it("scales accounts from the 8-decimal HBAR period back to 6-decimal USDC once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agent-"));
    const accounts = new AccountStore(dir);
    const { account } = await accounts.create("old");
    const file = join(dir, "agent-accounts.json");
    const raw = JSON.parse(await readFile(file, "utf8"));
    raw[account.userId] = { ...raw[account.userId], unit: "tinybar", limits: { ...account.limits, perTradeUnits: "1000000000", dailyUnits: "5000000000" }, usage: { ...account.usage, spentUnits: "100000000" } };
    await writeFile(file, JSON.stringify(raw));
    const a = (await accounts.get(account.userId))!;
    expect([a.limits.perTradeUnits, a.limits.dailyUnits, a.usage.spentUnits, a.unit]).toEqual(["10000000", "50000000", "1000000", "usdc"]);
    await accounts.save(a);
    expect((await accounts.get(account.userId))!.limits.perTradeUnits).toBe("10000000"); // not scaled twice
  });

  it("keeps accounts that were already 6-decimal (the first tUSDC accounts)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agent-"));
    const accounts = new AccountStore(dir);
    const { account } = await accounts.create("first");
    const file = join(dir, "agent-accounts.json");
    const raw = JSON.parse(await readFile(file, "utf8"));
    raw[account.userId] = { ...raw[account.userId], unit: undefined, limits: { ...account.limits, perTradeUnits: "25000000" } };
    await writeFile(file, JSON.stringify(raw));
    expect((await accounts.get(account.userId))!.limits.perTradeUnits).toBe("25000000");
  });
});

describe("agent tools", () => {
  it("buys within limits, records spend and logs the action to HCS", async () => {
    const { ctx, sent, logged, accounts, account } = await setup(2_000_000n);
    const r = await callTool(ctx(), "buy", { market: M, event: { eth_down: true }, shares: 5 });
    expect(r.ok).toBe(true);
    expect(sent).toEqual(["buy 12 5000000"]); // eth_down=yes -> states 2 and 3 -> mask 0b1100
    expect(logged[0]).toMatchObject({ type: "action", tool: "buy", user: account.userId, market: M, amountUnits: "2000000" });
    expect((await accounts.get(account.userId))!.usage.spentUnits).toBe("2000000");
  });

  it("refuses a trade over the limit and sends nothing", async () => {
    const { ctx, sent, logged } = await setup(6_000_000n);
    const r = await callTool(ctx(), "buy", { market: M, event: { btc_down: true }, shares: 50 });
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/refused: cost 6.00 USDC is over the per-trade limit/) });
    expect(sent).toEqual([]);
    expect(logged).toEqual([]);
  });

  it("explains mistakes instead of failing obscurely", async () => {
    const { ctx } = await setup();
    expect(await callTool(ctx(), "buy", { market: M, event: { sol_up: true }, shares: 1 })).toMatchObject({ ok: false, error: expect.stringMatching(/unknown event "sol_up".*btc_down, eth_down/) });
    expect(await callTool(ctx(false), "buy", { market: M, event: { eth_down: true }, shares: 1 })).toMatchObject({ ok: false, error: expect.stringMatching(/API key/) });
    expect(await callTool(ctx(), "buy", { market: "nope", event: {}, shares: -1 })).toMatchObject({ ok: false, error: expect.stringMatching(/bad input/) });
    expect(await callTool(ctx(), "fly", {})).toMatchObject({ ok: false, error: "unknown tool fly" });
  });

  it("reads markets without an account, and compound events map to the right paths", async () => {
    const { ctx } = await setup();
    const list = (await callTool(ctx(false), "list_markets", {})) as { ok: true; result: { events: { probability: number }[] }[] };
    expect(list.result[0]!.events.map((e) => e.probability)).toEqual([25, 20]);
    const prep = (await callTool(ctx(false), "prepare_buy", { market: M, event: { btc_down: true, eth_down: false }, shares: 2 })) as { ok: true; result: { transactions: { to: string; value?: string }[] } };
    // approve USDC to the market, then buy; no HBAR is sent with either
    expect(prep.result.transactions.map((t) => t.to)).toEqual(["0x00000000000000000000000000000000000000cc", M]);
    expect(prep.result.transactions.every((t) => t.value === undefined)).toBe(true);
  });

  it("stores rules and publishes JSON schemas for every tool", async () => {
    const { ctx, accounts, account } = await setup();
    const r = await callTool(ctx(), "set_rule", { market: M, event: { eth_down: true }, kind: "stop_loss", price: 0.1, shares: 3 });
    expect(r.ok).toBe(true);
    expect((await accounts.get(account.userId))!.rules[0]).toMatchObject({ kind: "stop_loss", mask: "12", shares: "3000000" });
    const schemas = toolSchemas();
    expect(schemas.length).toBeGreaterThanOrEqual(14);
    expect(schemas.find((s) => s.name === "buy")!.inputSchema).toMatchObject({ type: "object", required: expect.arrayContaining(["market", "event", "shares"]) });
  });
});

describe("agent name and purpose", () => {
  it("describe_agent names the account; get_account shows it", async () => {
    const { accounts, account, ctx } = await setup();
    const r = await callTool(ctx(), "describe_agent", { name: "Gold hedge", purpose: "Sell gold-up shares if USD/JPY stops falling." });
    expect(r.ok).toBe(true);
    const saved = await accounts.get(account.userId);
    expect(saved?.name).toBe("Gold hedge");
    expect(saved?.profileBy).toBe("agent");
    const a = await callTool(ctx(), "get_account", {});
    expect(a.ok && (a.result as { purpose: string }).purpose).toBe("Sell gold-up shares if USD/JPY stops falling.");
    expect((await callTool(ctx(), "describe_agent", {})).ok).toBe(false);
    expect((await callTool(ctx(false), "describe_agent", { name: "x" })).ok).toBe(false);
  });

  it("profileFromChat titles an agent from what the user said, and skips small talk", async () => {
    const { profileFromChat } = await import("../src/agent/chat.js");
    const reply = (content: string) => (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }))) as unknown as typeof fetch;
    const p = await profileFromChat([{ role: "user", content: "buy BTC up if ETH falls first" }], { apiKey: "k", fetch: reply('{"name":"BTC after ETH","purpose":"Buy BTC up once ETH down settles yes."}') });
    expect(p).toEqual({ name: "BTC after ETH", purpose: "Buy BTC up once ETH down settles yes." });
    expect(await profileFromChat([{ role: "user", content: "hello there friend" }], { apiKey: "k", fetch: reply('{"name":"","purpose":""}') })).toBeUndefined();
    expect(await profileFromChat([{ role: "user", content: "hi" }], { apiKey: "k", fetch: reply("{}") })).toBeUndefined();
  });
});

describe("market categories", () => {
  it("sorts a chain by the event that starts it", async () => {
    const { categoryOf } = await import("../src/category.js");
    const news = (label: string, question: string) => ({ id: "a", label, parent: null, linkType: "x", source: { kind: "judgment", question, resolversRequired: 2 }, window: { start: "", end: "" } });
    const pyth = (symbol: string) => ({ id: "a", label: symbol, parent: null, linkType: "x", source: { kind: "pyth_move", symbol, feedId: "0x", direction: "up", threshold: { unit: "pct", value: 1 }, maxConfidenceRatio: 0.005 }, window: { start: "", end: "" } });
    expect(categoryOf({ title: "", nodes: [news("Arsenal beat Real Madrid", "Does Arsenal win the match?")] } as never)).toBe("sports");
    expect(categoryOf({ title: "", nodes: [news("Trump signs a tariff order", "Does the President sign a tariff order?")] } as never)).toBe("politics");
    expect(categoryOf({ title: "", nodes: [news("The Fed cuts rates", "Does the FOMC cut?")] } as never)).toBe("economy");
    expect(categoryOf({ title: "", nodes: [pyth("Crypto.BTC/USD")] } as never)).toBe("crypto");
    expect(categoryOf({ title: "", nodes: [pyth("Metal.XAU/USD")] } as never)).toBe("economy");
  });
});
