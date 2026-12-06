# Domino Markets: plan, step by step

Status as of 2026-12-05. The concept and the reasoning are in [PLAN.md §5](PLAN.md); this file is the working plan: what each step has to do, what it needs, and how we know it is done.

**The idea in one line:** anyone creates a market on an event; Domino links the chain of events that drive it, opens the market at the AI agents' forecast, and reprices it automatically as each upstream event resolves.

## Status

| # | Step | State |
|---|---|---|
| 1 | Market contract (combinatorial LMSR) | **Done**, 29 contract tests |
| 2 | TypeScript client, deployment, first live markets | **Done**: Hedera testnet is home; Base Sepolia keeps the first market |
| 3 | Relay: Hedera resolutions into markets | **Done, proven live** on both networks |
| 4 | Chain builder, launch flow, market API | **Done**, a live launch is running (see step 4) |
| 5 | Agent toolset (one set of tools for the agent window and MCP) | **Done, proven live** (see step 5) |
| 6 | MCP server (Claude, ChatGPT and other MCP clients) | **Done**, tested live over HTTP and stdio; added to Claude Desktop |
| 7 | Dashboard: agent window and market pages | **Done, proven live** (see step 7) |
| 8 | Hardening and submission | Pending |

## Decisions that differ from PLAN.md

- **Markets run on Hedera** (Hedera testnet EVM, chain 296), next to the agents, forecasts and resolutions. The contracts are plain EVM with the compiler pinned to Cancun, and the collateral is a plain ERC-20, so no HTS token association is needed. The first deployment, on Base Sepolia next to the Bloxchain treasury, stays live, and the relay serves both networks.
- **Markets pay in USDC** (since Dec 6): Circle's native USDC on Hedera, HTS token `0.0.429274` on testnet (EVM `0x…068cda`), 6 decimals, used through its ERC-20 facade. A Hedera contract must be associated with an HTS token before it can hold it, so the factory calls `associateCollateral()` (HIP-719 `associate()`) on every new market. Buys are approve + buy; gas is HBAR. Before that, markets briefly paid in **native HBAR**: The factory's collateral is `address(0)`: buys send HBAR with the call (`msg.value`, any excess comes straight back), and sells, winnings, refunds and fees are paid in HBAR. Inside the EVM amounts are tinybars, so 1 share = 1e8 tinybars = 1 HBAR (JSON-RPC values are weibars, tinybars × 1e10). No token, no approval step, no faucet: testnet HBAR comes from the Hedera faucet. The first markets used a test token, tUSDC; they stay on-chain as history on the earlier factory.
- **No conditional bets in v1; compound events instead.** An event is any AND/OR/NOT combination of node outcomes. Because they are all priced by one maker, a conditional exposure can be built from compound events. A one-click "A given B" ticket comes later.
- **v1 trust: one resolver address, no challenge window.** The resolver key is separate from the market creator. A governed resolver with a challenge window is step 6.

## Step 1: Market contract. DONE

`contracts/src/DominoMarket.sol` (`DominoMarket` and `DominoMarketFactory`), tests in `contracts/test/DominoMarket.t.sol`.

What it does:
- Prices the 2^n paths through a chain (up to 6 events, 64 paths) with one LMSR, so a headline, a compound event and its complement are always consistent.
- `buy` / `sell` any event (a bitmap of paths) with slippage limits. Weights are stored as exp(q/b), so a trade costs one exp, one ln and a pass over the event's paths.
- `resolveNode` removes every path that contradicts the outcome and the rest renormalise: the domino effect. When all nodes are resolved the market settles, winners `redeem`, and the creator and fee recipient `claim`.
- `cancel` for an unusable oracle result: users get their net spend back, scaled down pro rata if the pool cannot cover it.
- The creator's deposit must cover the maker's worst-case loss, b × ln(1 / p_min). Opening probabilities must each be at least 0.1%.

Evidence it works:
- 17 market tests plus 12 vault tests, all passing.
- Fuzz (3,000 runs): the maker's loss never exceeds the bound; the pool always covers payouts and fees; cancel is always solvent.
- A worst-case attack test lands within 7% of the bound without passing it, so the bound is tight, not vacuous.
- No round-trip profit; path independence within 4 units.
- Built with the optimizer and `via_ir` so the factory (14 KB) is far under the 24,576-byte limit.

## Step 2: Client, deployment, first market. DONE

`packages/markets` (`@domino/markets`): `jointProbabilities` (forecast to opening prices, floored and normalised), event bitmaps, a typed client (`create`, `view`, `quote`, `buy`, `sell`, `resolveNode`, `cancel`, `redeem`, `refund`), a deployer and a CLI. 6 unit tests.

Live on **Hedera testnet** (home):

| What | Address |
|---|---|
| `DominoMarketFactory`, USDC | [`0xdd4f282cfdf0490d780e433ae38fe836b59d0fe7`](https://hashscan.io/testnet/contract/0xdd4f282cfdf0490d780e433ae38fe836b59d0fe7) |
| Earlier factory, native HBAR (history) | [`0xbf4be58ca1ce8e13ae110bb6e8e42ca73c37ad4f`](https://hashscan.io/testnet/contract/0xbf4be58ca1ce8e13ae110bb6e8e42ca73c37ad4f) |
| Earlier factory, test token tUSDC (history) | [`0x29b54b1ca284a5066d0c3bb1617027b7af5dec12`](https://hashscan.io/testnet/contract/0x29b54b1ca284a5066d0c3bb1617027b7af5dec12) |
| Market resolver (relay key; funded with 10 HBAR) | `0x096a04e9711E8D8762fe16bBE8c8807788fbb360` |
| Market on the BTC → ETH chain for 14:00 UTC, opened at the agents' consensus | [`0x025bd2bB3A2B3258567b1020600ce040B488D8fE`](https://hashscan.io/testnet/contract/0x025bd2bB3A2B3258567b1020600ce040B488D8fE) |
| First trade on it: 3 shares of "ETH up" moved ETH up from 10.6% to 17.8% and BTC up from 13.5% to 15.9% (the paths are linked) | [tx](https://hashscan.io/testnet/transaction/0x1c81a00a7154ea6ab3c8819fd0edcfb959e4373c15404e4906c13a5caf446993) |

Also live on Base Sepolia (the first deployment):

| What | Address |
|---|---|
| `tUSDC` / `DominoMarketFactory` | `0xf3d5cb41109d3d542b191e3303e11e7c5dcbb046` / `0xfe5ebff7294764f5d6d7f4054a6f4d3cf20b06be` |
| Market on the 13:00 UTC rehearsal chain | [`0xB474E7BF5a5F3153B2E504DB05064653602FCFC2`](https://sepolia.basescan.org/address/0xB474E7BF5a5F3153B2E504DB05064653602FCFC2) |

Opening prices matched the forecast both times (e.g. P(ETH up) 7.9% = 9.2% × 22% + 90.8% × 6.4% on the Base market).

Still to do in this step:
- Create the FOMC market on Dec 9, once the agents' round exists (the chain has no forecast before then).
- Add the addresses and BaseScan links to the README.

## Step 3: Relay, Hedera resolutions into markets. DONE, proven live

`packages/services/src/marketrelay.ts`, wired into the daemon (`MARKET_RESOLVER_KEY` enables it). 6 tests with fakes cover ordering, idempotency, the invalid-node cancel, `needs_review` not cancelling, ignoring markets that are settled, foreign or built for a different spec, and one failing market not blocking another. The daemon was restarted with it at 12:43 UTC.

**Live proof (2026-12-05):** on the 13:00 UTC rehearsal chain the resolver recorded on HCS at 13:30:52 that BTC rose ≥ 0.4% (the market had priced it at 9.2%). The relay reported it to market `0xB474…FCFC2` at 13:31:28 with no human step, and "ETH up" repriced from **7.9% to 21.9%**, exactly the agents' P(ETH up | BTC up). The relay now serves Hedera and Base markets from one daemon.

What it has to do:
1. On every daemon tick, list the factory's markets and match each to a chain in the local store by `chainId` (and check the market's `specHash` equals the chain's).
2. Rebuild the chain ledger from HCS (already done by `Domino.ledger`) and take its resolved outcomes.
3. For each node that is resolved on HCS but not on the market: call `resolveNode(node, happened)` from the market-resolver key, in topological order.
4. If a node is final-`invalid` (stale or missing print): call `cancel()`, so users are refunded.
5. Be idempotent and crash-safe: read the market's `resolvedMask` first; never double-send; one failed market never blocks the others; log each transaction.
6. Skip finished markets (settled or cancelled).

Needs: `MARKET_RESOLVER_KEY` (generated, funded with 0.002 ETH), the factory address from `deployments/markets.base-sepolia.json`.

Done when: the rehearsal market resolves both nodes from HCS tonight (windows end about 14:00 UTC), the market settles, and a test trade redeems. Unit tests with a fake client cover ordering, idempotency, the invalid-node cancel and one failing market.

## Step 4: Chain builder, launch flow and market API. DONE

**Builder** (`packages/agents/src/builder.ts`):
- **Input:** a target event (feed, direction, threshold, window).
- **Candidates:** every other readable feed, up or down, with a threshold of about half a typical window move. Each one is scored with the same history replay the agents' baseline uses.
- **Ranking:** by z-score. A link is **supported** only with a gap of at least 5 points and **z ≥ 2.5**. The bar is strict on purpose: up to 12 candidates are tried per link, and the tests showed a looser bar "finds" links in pure noise.
- **Chain shape:** only the first link may be weak (a market needs two events). Weak links further upstream are left out and the draft says why.
- **Market hours:** FX and gold drivers are skipped when their market is closed (weekends).
- **Tests:** 5 tests on synthetic markets, including a planted USD/JPY → ETH link and pure noise.

**History:** Hermes rate-limits sampled history (HTTP 429), so drafts read history from Pyth MCP candles (one call per feed, same key). Hermes still resolves events with signed prices. A live draft over 10 days takes about 27 seconds.

**Launch flow** (`packages/services/src/marketops.ts`):
- `launch` registers the chain on HCS and records a market request.
- The daemon's `createPending` opens the market from the agents' consensus as soon as their round exists, and only before the deadline.
- The relay then resolves it.
- API: `GET /api/markets`, `POST /api/markets/draft`, and `POST /api/markets/launch` (needs `DOMINO_API_TOKEN`).
- CLI: `market:draft`, `market:launch`, `markets`.

**Live run (2026-12-05):**

| Item | Result |
|---|---|
| Draft for "ETH down ≥ 0.5%, 18:00–19:00 UTC" | BTC down → ETH down, supported: 35% after BTC falls vs 16% otherwise (n = 46 / 192, z = 2.6) |
| Rejected upstream link | SOL → BTC (z = 1.2) |
| Skipped drivers | FX and gold (closed) |
| Launch | Chain on topic `0.0.11746674`, Hedera market requested |
| Next, unattended | ~16:00 UTC the agents forecast and the market opens; 18:00 and 19:00 UTC the market resolves |

The first Base market resolved fully by itself: BTC up at 13:31 and ETH up at 14:05, so it settled.

## Step 5: Agent toolset. DONE, proven live

`packages/services/src/agent/` (`accounts.ts`, `tools.ts`, `runtime.ts`).

**18 tools** (14 at first; the wallet tools came with MetaMask trading, then set_scenario and describe_agent), one definition each (name, description written for an LLM, input schema, read or write). The agent window and MCP will call exactly these.

| Kind | Tools |
|---|---|
| Read | `list_markets`, `get_market`, `explain_market`, `draft_chain`, `get_account`, `quote`, `wallet`, and for self-signing wallets `prepare_buy` (one payable transaction), `prepare_sell`, `prepare_redeem` |
| Write | `launch_market`, `buy`, `sell`, `redeem`, `set_rule`, `cancel_rule` |

**Agent accounts:**
- One Hedera EVM account per user, created with 10 testnet HBAR from the operator (gas and trading money); the user tops it up by sending HBAR to it. Default limits: 10 USDC a trade, 50 a day (now funded with 5 HBAR for gas and 5 USDC).
- The user holds an API key that is shown once and stored only as a hash. Their public id is a prefix of that hash.
- **Limits are checked before anything is sent:** per-trade cap, daily cap, an optional market allowlist, a kill switch, and launches per day.
- Every write is logged to the market's chain topic as an HCS `action` message.
- Contract errors come back in plain words (for example "too large for this market's liquidity in one go").

**Rules:** stop-loss and take-profit run every daemon tick, selling what the user holds on the event's still-possible paths.

**Tests:** 7 (limits, refusals send nothing, HCS logging, error messages, compound events, schemas).

**Live run (2026-12-05, Hedera market `0x025b…D8fE`):**

| Time (UTC) | Event |
|---|---|
| Setup | Demo agent account `0x7bCc…0d55` created and funded; it bought 4 "ETH up" shares (17.8% → 32.6%, 1.00 tUSDC), logged at HCS seq 14 |
| Refusals | 90 shares (90.90 tUSDC) refused by the 25 tUSDC per-trade limit, with nothing sent; 200 shares refused as too large for the market |
| 14:30:33 | BTC rose 3.1%, resolved on HCS |
| 14:31:22 | The relay repriced the Hedera market |
| 14:35:49 | The take-profit (ETH up ≥ 60%) fired at 67.6% and sold the 4 shares for 2.31 tUSDC, logged at HCS seq 15 |

## Step 6: MCP server. DONE

`packages/services/src/agent/mcp.ts`: the 14 tools over MCP, with server instructions that explain markets, events and limits to the model, and annotations that mark read-only and destructive tools.

**Two ways to connect:**
- **stdio:** `domino mcp`, for Claude Desktop and Claude Code on the same machine. The API key comes from `DOMINO_AGENT_API_KEY`, and logs go to stderr so stdout carries only the protocol.
- **Streamable HTTP:** `domino mcp:http [port] [host]` serves `POST /mcp` (stateless; default `127.0.0.1:8790`). Send `Authorization: Bearer <Domino API key>`. A wrong key gets 401; with no key, only the read tools succeed.

**Tested:**
- 3 tests with the SDK's in-memory client.
- Live over HTTP with a real MCP client: wrong key refused; 14 tools; both markets with their outcomes; the agent account; the agents' explanation of a market.
- Live over stdio, started from outside the repo exactly as Claude Desktop starts it.

**Claude Desktop:** the `domino` server is in `%APPDATA%\Claude\claude_desktop_config.json` (a backup of the previous file sits next to it). Restart Claude Desktop, then ask: "Using Domino, list the markets and explain the open one."

**ChatGPT and other hosted clients:** these need the HTTP server at a public HTTPS address (a host or a tunnel). Not set up yet.

## Step 7: Dashboard: agent window and market pages. DONE

**API:**
- `GET /api/markets/:address`: prices, paths, and the agents' explanation.
- `POST /api/agent/tool`: one tool call.
- `POST /api/agent/chat`: a Groq tool loop over the same 14 tools. It confirms before writes unless the user asked for that exact action.
- `POST /api/agent/account`: a new agent account. The key is returned once, and creation is capped per day because each account gets 3 HBAR from the operator.

**Dashboard:**
- `/markets`: every market with its events.
- `/markets/[address]`:
  - event tiles;
  - every path with its probability;
  - "why it is priced here" (the agents' consensus against the statistical baseline, plus the critic);
  - a yes / no / any trade ticket that trades through the agent account.
- **The agent window,** on every page:
  - connect a key or create a demo account (the key stays in that browser);
  - chat;
  - a trail of the tools used, with writes shown in amber.

**Fixed along the way:**
- `scrollIntoView` returning a Promise crashed the page through a React effect.
- The price ticker asked for feeds the key cannot read, and polled Hermes every few seconds with the resolver's key. It now asks only for readable feeds, with a 30-second server cache.

**Live run (2026-12-05):**

| UTC | What happened |
|---|---|
| 16:01 | The agents forecast and committed the launched chain `mkt-eth-down-202612051800` |
| 16:02:15 | The daemon opened its market `0x3716…10Bf` on Hedera from their consensus, with nobody involved |
| 16:03:59 | In the agent window: "If ETH down is under 40%, buy 3 shares". The agent read the market and the forecast (ETH down 21%; 37.7% if BTC falls first, 16.8% if not), quoted, and bought 3 shares for 0.72 tUSDC (ETH down → 26.7%), logged at HCS seq 7 |
| Next | The market resolves at 18:00 and 19:00 UTC |

## Step 8: Hardening and submission

- A governed resolver with a challenge window.
- A one-click conditional ("A given B") ticket.
- Market fees to the forecasters' reward pool.
- README and demo video: create → agent forecasts → market opens → trade → a resolution reprices it → redeem.

## Risks

- **Regulation:** real-money prediction markets are regulated in many places. This stays on testnet with a valueless token until there is legal advice.
- **Resolver trust:** one key reports outcomes today, and Pyth MCP/Hermes prices from our own resolver are not signed on-chain. Documented, and step 6 narrows it.
- **Gas:** a first buy of a 32-path event writes about 100 storage slots (a few million gas). Fine on an L2 testnet; on a mainnet-scale deployment, split markets or pack storage.
- **Liquidity:** b is small (5 to 20 tUSDC) so prices move a lot per trade. Each market's worst-case loss is known in advance and funded by its creator.
