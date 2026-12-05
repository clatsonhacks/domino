# Domino Markets: plan, step by step

Status as of 2026-12-05. The concept and the reasoning are in [PLAN.md §5](PLAN.md); this file is the working plan: what each step has to do, what it needs, and how we know it is done.

**The idea in one line:** anyone creates a market on an event; Domino links the chain of events that drive it, opens the market at the AI agents' forecast, and reprices it automatically as each upstream event resolves.

## Status

| # | Step | State |
|---|---|---|
| 1 | Market contract (combinatorial LMSR) | **Done**, 29 contract tests |
| 2 | TypeScript client, deploy, first live market | **Done** (on Base Sepolia) |
| 3 | Relay: Hedera resolutions into markets | **Built and tested**; live proof pending (see below) |
| 4 | Chain builder and market API | Pending |
| 5 | Dashboard: create, trade, positions | Pending |
| 6 | Hardening and submission | Pending |

## Decisions that differ from PLAN.md

- **Base Sepolia, not Hedera EVM.** Markets live on the same chain as the Bloxchain treasury, with standard ERC-20 collateral. Hedera EVM would need HTS token association and precompile handling for the collateral; that is extra risk for the time we have. HCS stays the source of truth for forecasts and resolutions; a relay carries them across. The contract is chain-agnostic and can be redeployed on Hedera later.
- **Collateral is `tUSDC`, a public test token.** `faucet()` gives anyone 1,000 a day, so judges can trade without an external faucet. It has no value. Circle USDC would need faucet USDC for every creator and trader.
- **No conditional bets in v1; compound events instead.** An event is any AND/OR/NOT combination of node outcomes ("ETH up AND BTC not up"). Because they are all priced by one maker, a conditional exposure can be built from compound events. A one-click "A given B" ticket comes later.
- **v1 trust: one resolver address, no challenge window.** The resolver key is separate from the market creator. A governed account as resolver, with a challenge window, is step 6.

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

Live on Base Sepolia:

| What | Address |
|---|---|
| Test token `tUSDC` | `0xf3d5cb41109d3d542b191e3303e11e7c5dcbb046` |
| `DominoMarketFactory` | `0xfe5ebff7294764f5d6d7f4054a6f4d3cf20b06be` |
| Market resolver (relay key) | `0x096a04e9711E8D8762fe16bBE8c8807788fbb360` |
| First market: BTC → ETH rehearsal chain, opened at the agents' consensus | `0xB474E7BF5a5F3153B2E504DB05064653602FCFC2` |

Opening prices matched the forecast: P(BTC up) 9.2%, P(ETH up) 7.9% = 9.2% × 22% + 90.8% × 6.4%.

Still to do in this step:
- Create the FOMC market on Dec 9, once the agents' round exists (the chain has no forecast before then).
- Add the addresses and BaseScan links to the README.

## Step 3: Relay, Hedera resolutions into markets. BUILT, live proof pending

`packages/services/src/marketrelay.ts`, wired into the daemon (`MARKET_RESOLVER_KEY` enables it). 6 tests with fakes cover ordering, idempotency, the invalid-node cancel, `needs_review` not cancelling, ignoring markets that are settled, foreign or built for a different spec, and one failing market not blocking another. The daemon was restarted with it at 12:43 UTC.

Live proof: the rehearsal chain's first node ends at 13:30 UTC and the second at 14:00 UTC, so the relay should report both on market `0xB474…FCFC2` shortly after (Pyth grace plus the daemon's 30-second tick). Check with `node --env-file=.env packages/markets/dist/cli.js status 0xB474E7BF5a5F3153B2E504DB05064653602FCFC2`.

Goal: a market resolves itself from the same HCS resolutions that grade the agents, with no manual step.

What it has to do:
1. On every daemon tick, list the factory's markets and match each to a chain in the local store by `chainId` (and check the market's `specHash` equals the chain's).
2. Rebuild the chain ledger from HCS (already done by `Domino.ledger`) and take its resolved outcomes.
3. For each node that is resolved on HCS but not on the market: call `resolveNode(node, happened)` from the market-resolver key, in topological order.
4. If a node is final-`invalid` (stale or missing print): call `cancel()`, so users are refunded.
5. Be idempotent and crash-safe: read the market's `resolvedMask` first; never double-send; one failed market never blocks the others; log each transaction.
6. Skip finished markets (settled or cancelled).

Needs: `MARKET_RESOLVER_KEY` (generated, funded with 0.002 ETH), the factory address from `deployments/markets.base-sepolia.json`.

Done when: the rehearsal market resolves both nodes from HCS tonight (windows end about 14:00 UTC), the market settles, and a test trade redeems. Unit tests with a fake client cover ordering, idempotency, the invalid-node cancel and one failing market.

## Step 4: Chain builder and market API

Goal: a user types the event they care about and gets a ready-to-register chain.

What it has to do:
1. **Input:** one target event (a feed, a direction, a threshold, a time window).
2. **Candidates:** propose upstream drivers from (a) a catalog of known transmission paths, using only feeds the Pyth key can read (BTC, ETH, SOL, gold, EUR/USD, USD/JPY) plus Kalshi and BLS events, and (b) an optional Groq "architect" call that suggests drivers with a one-line reason each.
3. **Statistical check:** replay history and keep a link only if P(child | parent) − P(child | not parent) is clearly above zero with enough samples (the baseline already gates at n ≥ 5); say plainly when the evidence is thin.
4. **Validate:** windows ordered, every feed entitled, at most 6 nodes, a resolvable source for each node, the commit deadline before the first window.
5. **API:** `POST /api/markets/draft` (returns the proposed chain, the reasons, the sample counts), `POST /api/markets` (registers the chain on HCS, runs the agents' round, creates the market contract), `GET /api/markets`, `GET /api/markets/:address` (prices, paths, positions).

Needs: the services API process, Groq, and the factory; a funded creator key for server-created markets (or the user's wallet, step 5).

Done when: from "ETH down 1% tomorrow 15:00 UTC" the draft returns a valid chain with at least two linked events and honest support numbers, and registering it produces a live market.

## Step 5: Dashboard: create, trade, positions

Goal: a person can create a market and trade it from the browser, with their own wallet.

What it has to do:
- **Markets list and market page:** the chain stage showing each event's market price, a bar for every path (and how each path repriced when a node resolved), and the market's state.
- **Trade ticket:** toggle each event yes / no / any to build an event, see the quote and price impact, set slippage, approve and buy or sell. Wallet connection through the injected wallet and viem, on Base Sepolia; no server holds user funds. A "get 1,000 tUSDC" button calls the faucet.
- **Positions:** shares per path, the current value, redeem after settlement, refund after a cancel.
- **Create market wizard:** the target event, then the proposed chain and its reasons, the opening prices, the deposit and worst-case loss in plain words, then the wallet transactions.

Needs: step 4's API for drafts; the deployment file for addresses; the existing design system.

Done when: from a fresh browser wallet, a user claims tUSDC, buys a position on the rehearsal or FOMC market, watches it reprice after a resolution, and redeems.

## Step 6: Hardening and submission

- **Governed resolver and a challenge window:** the Bloxchain account as the resolver behind its timelock, with a window in which a bonded dispute pauses settlement. This is the main trust gap today.
- **Conditional ticket:** "A given B" as one click.
- **Fee loop:** route market fees to the treasury vault and into the agents' reward pool.
- **Deploy on Hedera EVM** if there is time.
- **Docs and demo:** the README gets addresses and a market walkthrough; the video shows create → trade → a resolution repricing the market → redeem.

## Risks

- **Regulation:** real-money prediction markets are regulated in many places. This stays on testnet with a valueless token until there is legal advice.
- **Resolver trust:** one key reports outcomes today, and Pyth MCP/Hermes prices from our own resolver are not signed on-chain. Documented, and step 6 narrows it.
- **Gas:** a first buy of a 32-path event writes about 100 storage slots (a few million gas). Fine on an L2 testnet; on a mainnet-scale deployment, split markets or pack storage.
- **Liquidity:** b is small (5 to 20 tUSDC) so prices move a lot per trade. Each market's worst-case loss is known in advance and funded by its creator.
