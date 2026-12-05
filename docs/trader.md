# Domino trading agent (`@domino/trader`)

The trading agent acts on Domino's pooled consensus forecast. It holds HBAR exposure against USDC on SaucerSwap V2 (Hedera), re-decides every time an upstream node of the chain resolves, and posts every decision, including every abstention, to the chain's HCS topic.

```
mirror node ─▶ buildLedger (spec, outcomes, invalid nodes)
round.json  ─▶ consensus, baseline, disagreement
                    │
                    ▼
            policy.decide()  ── pure, tested; one-sentence reason
                    │ TradeDecision
                    ▼
            Executor ── QuoterV2 quote ─▶ amountOutMin
                    │   route: immediate | scheduled (co-sign)
                    ▼
   Hedera Agent Kit v4  HederaAgentAPI.run("domino_saucerswap_swap_tool")
      └─ TradeGuardPolicy hook re-checks every limit ─▶ blocks or lets it through
      └─ AUTONOMOUS: sign + submit     RETURN_BYTES (dry run): freeze, never send
                    │
                    ▼
            TradeMessage ─▶ chain HCS topic (@domino/hedera submit/encode)
```

## How it decides

**Instrument.** The only thing traded is HBAR vs USDC, measured as a signed USD deviation from a neutral book (+ = overweight HBAR, − = holding USDC instead). Nodes map to it only where the mapping is honest:

| Node source (Pyth symbol) | Mapping |
|---|---|
| `Crypto.HBAR/USD` | direct, beta 1 (preferred) |
| `Crypto.BTC/USD` | proxy, beta 0.6 (used only if no HBAR node is still open) |
| everything else (US2Y, DXY, gold, CPI, Kalshi odds) | informational: moves the probabilities of tradable nodes through the chain, never traded |

**Target.** The earliest still-open tradable node (direct before proxy). In the FOMC chain that is `hbar_down`.

**Probabilities.** `P = currentProbabilities(spec, consensus, outcomes)[target]` and `Q = currentProbabilities(spec, baseline, outcomes)[target]` from `@domino/core`. Resolved nodes are fixed at 0 or 1, so when `us2y_up` resolves, `P(dxy_up)`, `P(btc_down)` and `P(hbar_down)` all move. The baseline is the round's market-implied or historical-rate forecast. Because the baseline has no transmission between links, a resolution moves `P` more than `Q`, and that difference is the edge.

**Sizing.** The node is a binary event, so the full-Kelly fraction is `(P−Q)/(1−Q)` when backing it and `(Q−P)/Q` when fading it. Target exposure = `sign × min(maxKellyBet, kellyFraction × kelly × |beta|) × bankroll`, capped at `maxPositionUsd`. Sign: an "HBAR down" event that is more likely than the baseline gives a short (sell HBAR); an "HBAR up" event gives a long. Each trade moves the book toward the target by at most `maxNotionalPerTradeUsd`.

**Order of checks (first match wins):**

| Check | Result |
|---|---|
| kill switch | abstain; no transactions at all, exits included |
| forecast doesn't match the spec | abstain |
| no tradable node | abstain (or close a leftover position) |
| target resolved or its window closed | exit to flat |
| target window in progress | hold |
| upstream node posted invalid / needs review, or overdue by `unresolvedGraceSec` | target 0 (exit if holding, else abstain) |
| disagreement on any live dependency > `maxDisagreement` (missing = unknown = too high) | target 0 |
| `|P−Q| < minEdge` | target 0 |
| less than `minTimeBeforeWindowSec` to the window, or daily P&L ≤ −`dailyLossLimitUsd` | reduce-only: can shrink, cannot grow or flip |
| change < `minTradeUsd` | hold |

"Live dependencies" are the target and its ancestors up to the nearest resolved one: once a node resolves, disagreement above it no longer matters.

Example (FOMC chain, consensus links 0.85/0.15, 0.8/0.2, 0.85/0.15; baseline 0.5 everywhere; $1,000 bankroll, quarter Kelly):

1. Before the decision, `P(hbar_down)` is 0.50 and `Q` is 0.50. → *"Consensus P(hbar_down) 50.0% is within 5.0pp of the baseline 50.0% (edge 0.0pp), so no position is taken."*
2. `us2y_up` resolves yes, so `P(hbar_down)` becomes 0.647. → *"Sell $73.50 of HBAR (enter) because consensus P(hbar_down) 64.7% vs baseline 50.0% is a 14.7pp edge, 0.25x Kelly (full 0.29) targets $73.50 short HBAR."*
3. `dxy_up` resolves no, so `P(hbar_down)` becomes 0.29, before the HBAR window opens. → buy $100 (flip, capped per trade).
4. `hbar_down` resolves. → exit to flat.

## Defense in depth

Every limit is enforced twice:

1. **Policy** (`src/policy.ts`): decides the target with the limits in mind.
2. **Agent Kit policy hook** (`TradeGuardPolicy` in `src/guard.ts`, extends `AbstractPolicy` from `@hashgraph/hedera-agent-kit`). It is registered in `Context.hooks` and runs inside the swap tool, after parameter normalisation and before the transaction is built. It re-reads live state at that moment (the kill-switch file, exposure including pending schedules, and today's P&L). It then checks:
   - kill switch
   - token allowlist (WHBAR and USDC only)
   - per-trade notional
   - resulting position (risk-reducing trades still pass)
   - daily loss limit (increases only)
   - `amountOutMin > 0`, `amountOutMin ≤ quote`, and implied slippage ≤ `maxSlippageBps`
   - un-scheduled trades above the co-sign threshold, which it rejects
   - deadline sanity

   It also guards `approve_token_allowance_tool`: the spender must be the router, and the amount can be at most one trade's size. A block throws, Agent Kit's `BaseTool` returns `raw.status = "ERROR"`, nothing is signed, and the executor posts a `blocked` TradeMessage that lists the violated limits.

## Execution on SaucerSwap

The SaucerSwap Agent Kit plugins were reviewed and are not used for execution:

- `saucer-swap-plugin@0.3.1` (saucerswaplabs) submits swaps with `amountOutMinimum: 0`. Its README lists this under "Known limitations".
- `hak-saucerswap-plugin@2.1.1` (third party) depends on axios and an API key.

Instead, `src/plugin.ts` registers its own Agent Kit plugin (`domino-saucerswap`) with two tools:

- `domino_saucerswap_quote_tool` (`BaseQueryTool`)
- `domino_saucerswap_swap_tool` (`BaseTransactionTool`)

It calls the router directly with a `ContractExecuteTransaction` (`@hiero-ledger/sdk`). The ABI was verified against SaucerSwap's V2 docs and the router ABI shipped in the official plugin:

- HBAR → USDC: `multicall([exactInput({path, recipient, deadline, amountIn, amountOutMinimum}), refundETH()])`, with a payable amount equal to `amountIn` in tinybar.
- USDC → HBAR: `multicall([exactInput({... recipient: router}), unwrapWHBAR(0, user)])`. This needs a router spender allowance on USDC, which the executor approves for exactly the trade size via Agent Kit's `approve_token_allowance_tool`.
- `path` = WHBAR token (20 bytes) | fee (uint24) | USDC (20 bytes).
- `amountOutMinimum` = fresh `QuoterV2.quoteExactInputSingle` (mirror-node `POST /api/v1/contracts/call`) × (1 − `slippageBps`).
- Router `deadline` = now + `TRADER_SWAP_DEADLINE_SEC`.

**Dry run** (the default, `TRADER_DRY_RUN=1`): Agent Kit runs in `RETURN_BYTES` mode. The trader quotes, the guard runs, and the transaction is built and frozen. Nothing is signed, nothing is sent, and by default nothing is posted to HCS either.

## Scheduled co-sign flow (large trades)

Trades with notional above `TRADER_COSIGN_THRESHOLD_USD` are never executed directly:

1. Setup (once): create a **vault account** whose key is a 2-of-2 `KeyList` of the trader key and the co-signer key, for example `KeyList.of(traderPub, coSignerPub).setThreshold(2)`. Fund it, associate USDC, and have both parties sign a standing router allowance on USDC capped at `maxPositionUsd`. The executor checks this allowance on the mirror node and blocks a scheduled USDC → HBAR trade if it is too low.
2. The trader submits a `ScheduleCreateTransaction` wrapping the swap `ContractExecuteTransaction`, with these settings:
   - `setPayerAccountId(vault)`, so the swap runs from and pays out to the vault.
   - `setExpirationTime(now + TRADER_SCHEDULE_EXPIRY_SEC)`. The router deadline is set to the same time, so a stale quote reverts instead of filling badly.
   - `setWaitForExpiry(false)`.
   - Admin key = the trader key, so stale schedules can be deleted.

   The trader's signature on the create counts as one of the vault's two required signatures.
3. The TradeMessage on HCS carries `status: "scheduled"` and the `scheduleId`.
4. The co-signer reviews and signs:
   ```bash
   pnpm --filter @domino/trader trader schedule 0.0.SCHEDULE        # status, memo, payer, decoded amountIn / amountOutMinimum / deadline
   pnpm --filter @domino/trader trader cosign 0.0.SCHEDULE --yes    # ScheduleSignTransaction with CO_SIGNER_KEY
   ```
   The swap executes as soon as the second signature lands. If nobody signs before expiry, the schedule lapses.
5. The runner polls `GET /api/v1/schedules/{id}` and books the fill once `executed_timestamp` is set. Until then, pending schedules count toward exposure, so the trader never schedules the same trade twice.

## Running

```bash
pnpm --filter @domino/trader build
# one decision, dry run
pnpm --filter @domino/trader trader run --chain fomc-2026-12 --topic 0.0.TOPIC --round .domino/rounds/fomc-2026-12.json --once
# loop every 60s, live
pnpm --filter @domino/trader trader run --chain fomc-2026-12 --topic 0.0.TOPIC --round round.json --interval 60 --live
pnpm --filter @domino/trader trader quote sell 5      # read-only QuoterV2 quote
pnpm --filter @domino/trader trader kill              # creates the kill file; the next guard check blocks everything
```

`--round` is a `RoundResult` JSON file from `@domino/agents` `runRound`. The trader uses its `consensus`, `baseline` and `disagreement`. The file is re-read on every tick. Identical consecutive abstentions and blocks are posted once rather than every tick. State (position, average cost, today's realised P&L, pending schedules) is kept in `TRADER_STATE_FILE`.

**In-process / simulation.** `createSimTrader({ chainId, topicId, readRecords, loadRound, submit, resolverAccountId, hbarUsd, now })` returns a `Runner` that uses the real policy and the real Agent Kit pipeline and guard, in `RETURN_BYTES` mode with an offline client. It uses a price-based quoter and posts real TradeMessages through the injected HcsWriter-style `submit(topicId, msg)`. Fills are booked on paper. Nothing touches a network.

## Environment

| Variable | Meaning |
|---|---|
| `HEDERA_NETWORK` | `testnet` (default) or `mainnet` |
| `HEDERA_MIRROR_URL` | mirror node (defaults per network) |
| `TRADER_ACCOUNT_ID`, `TRADER_KEY` | hot trading account and its **DER** private key; signs immediate swaps, schedule creations and HCS decision messages |
| `TRADER_VAULT_ID` | 2-of-2 vault for co-signed trades (without it, large trades are blocked) |
| `CO_SIGNER_ACCOUNT_ID`, `CO_SIGNER_KEY` | read only by `cosign`; keep them on the risk desk's machine, not the trader's |
| `RESOLVER_ACCOUNT_ID` | only this account's resolutions count (falls back to `HEDERA_OPERATOR_ID`) |
| `TRADER_DRY_RUN` | `1` (default) quote and build only; `0` or `--live` to send |
| `TRADER_KILL_SWITCH`, `TRADER_KILL_SWITCH_FILE` | either one stops all trading; re-read on every check |
| `TRADER_BANKROLL_USD` (500), `TRADER_MAX_NOTIONAL_USD` (100), `TRADER_MAX_POSITION_USD` (200), `TRADER_DAILY_LOSS_USD` (50) | sizing and limits |
| `TRADER_MIN_EDGE` (0.05), `TRADER_MAX_DISAGREEMENT` (0.15), `TRADER_MIN_LEAD_SEC` (900), `TRADER_UNRESOLVED_GRACE_SEC` (1800) | abstain thresholds |
| `TRADER_KELLY_FRACTION` (0.25), `TRADER_MAX_KELLY_BET` (0.2), `TRADER_MIN_TRADE_USD` (1) | Kelly sizing |
| `TRADER_COSIGN_THRESHOLD_USD` (50), `TRADER_SCHEDULE_EXPIRY_SEC` (900) | co-sign routing |
| `TRADER_SLIPPAGE_BPS` (50), `TRADER_MAX_SLIPPAGE_BPS` (100), `TRADER_SWAP_DEADLINE_SEC` (120) | execution protection |
| `SAUCERSWAP_ROUTER_ID`, `SAUCERSWAP_QUOTER_ID`, `WHBAR_TOKEN_ID`, `USDC_TOKEN_ID`, `SAUCERSWAP_POOL_FEE`, `SWAP_GAS` | override the market below |
| `TRADER_STATE_FILE` | position book (default `.domino/trader-state.json`) |

The trading account must be associated with USDC before trading.

## Testnet market (verified 2026-12-05)

| Item | Id | Source |
|---|---|---|
| SaucerSwapV2SwapRouter | `0.0.1414040` | docs.saucerswap.finance/developerx/contract-deployments; mirror `/contracts` |
| SaucerSwapV2QuoterV2 | `0.0.1390002` | same |
| WHBAR token (not the WHBAR contract `0.0.15057`) | `0.0.15058` | same; mirror `/tokens` |
| USDC (6 dp) | `0.0.5449` | `test-api.saucerswap.finance/v2/pools`: pool 91 (`0.0.9283328`), WHBAR/USDC at 0.30% (fee 3000), the deepest testnet pair |
| SAUCE (informational) | `0.0.1183558` | same |

A live `QuoterV2.quoteExactInputSingle` call for this pair succeeds through the testnet mirror node. On 2026-12-05 the testnet pool priced 1 HBAR at about 1.88 USDC. Testnet pool prices are arbitrary: limits and sizes are denominated in the pool's USDC, not real dollars.

Mainnet defaults are router `0.0.3949434`, quoter `0.0.3949424`, WHBAR `0.0.1456986` and USDC `0.0.456858`. The mainnet pool fee is **not** verified, so set `SAUCERSWAP_POOL_FEE` explicitly.

**HashScan links:**
- transactions: `https://hashscan.io/testnet/transaction/<txId>`
- schedules: `https://hashscan.io/testnet/schedule/<scheduleId>`
- decision topic: `https://hashscan.io/testnet/topic/<topicId>`

## Honest limits

- The edge is measured against the round's baseline forecast, not a live market price. Markets absorb macro news within seconds. The agent's value is in sizing before windows, re-sizing between resolutions, and abstaining, not in racing the news.
- BTC → HBAR beta (0.6) is a configurable assumption, not an estimate.
- Fills are booked at the quoted notional. The actual output is bounded below by `amountOutMin` but not read back from the transaction record.
- On-chain behaviour not exercised in tests:
  - A `ScheduleCreateTransaction` wrapping a router `ContractExecuteTransaction` with the vault as scheduled payer. `ContractExecuteTransaction` is listed as schedulable since consensus node release 0.57, but the network `scheduling.whitelist` was not checked live.
  - The swap gas limit (1.2M default, configurable). Hedera charges at least 80% of the gas limit.
