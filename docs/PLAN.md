# Domino: status and plan

Last updated: 2026-12-05. Repo: `github.com/clatsonhacks/domino`. Head: see `git log`.

This is the single place for what is built, what is in progress, and what is next. It also lays out the next big step: **turning Domino into a prediction market where anyone can create a market and Domino links the events behind it**.

---

## 1. What Domino is (today)

AI forecasting agents forecast **chains of linked events**, for example FOMC → US 2Y yield → dollar → BTC → HBAR.
- **Lock in.** Each agent commits a salted hash of its forecast to the **Hedera Consensus Service** before the event.
- **Grade.** Forecasts are graded **link by link** as each event resolves from oracle data, against a statistical baseline.
- **Pay.** Agents are paid for proven, cumulative skill by a **Bloxchain-governed treasury** on Base Sepolia.
- **Act.** A trading agent acts on the agents' consensus on Hedera (SaucerSwap), re-deciding as each upstream event resolves.

The full concept is in [idea.md](../idea.md) and the dashboard design in [design-spec.md](design-spec.md).

---

## 2. Completed

### 2.1 Core protocol (`packages/core`, `packages/hedera`)

| Item | State |
|---|---|
| Chain specs | Done. Up to 8 nodes, each with a time window and a source: Pyth price move, Kalshi odds shift or BLS release (zod-validated). |
| Spec rules | Done. Child windows start after the parent's, the deadline is at or before the root, and there are no cycles. |
| Forecast format | Done. P(root), plus P(child given parent happened) and P(child given it didn't) for every link: the full joint distribution. |
| Scoring | Done. Log score per link given the realised parent; it adds up exactly to the chain's total score (chain rule). Skill = agent minus baseline. |
| Commit-reveal | Done. sha256 of the canonical JSON of {forecast, salt}, browser-safe. |
| HCS ledger | Done. The chain's state is rebuilt from a topic by anyone, with all identity and timing rules applied. |
| Message validation | Done. Every message on the wire is schema-checked; malformed ones are dropped and never break readers. |
| Mirror-node reader | Done. Chunked messages are reassembled, reads are incremental, and raw chunks are cached. |
| Chunked submits | Done. The sequence number returned is the last chunk's, which is what readers see. |

### 2.2 Oracles (`packages/oracle`)

| Item | State |
|---|---|
| Pyth via Hermes (`PythClient`) | Done and **tested live with your key**: real-time prices and `at(t)` history with signed updates; the signed update's hash is the resolution evidence. This is the default source. |
| Pyth via hosted MCP (`PythMcpClient`) | Done, tested live, kept as an option (unsigned, slower): set `PYTH_PRO_ACCESS_TOKEN` to use it. |
| Entitlement guard | Done. `chain:register` refuses chains with feeds the key cannot read. |
| Kalshi | Done. Implied probability, with snapshots at window boundaries. |
| BLS CPI | Done. Year-on-year from index levels with exact rounding; throttled replies are detected. |
| Price-node resolver | Done. Stale or low-confidence prints make the node invalid, never a guess. |
| News oracle (`src/news`) | Done and **tested live**. Polls 12 registered RSS feeds (White House, USTR, Fed as primary; BBC, NPR, Guardian, CNBC, NBC, Al Jazeera, Politico, Fox, CBS as news) every 10 min. Two readers from different model families (gpt-oss, qwen) return exact quotes; code checks each quote is verbatim, unhedged, in the window and on the subject. The primary source decides alone after a 60-min correction window, otherwise ≥2 independent publishers (same owner, shared wire text or citations count once); both readers must agree. NO only by absence with gap-free polling. Every settlement is a sha256-hashed record that replays without a model. Live: the John Wayne renaming order (YES, 4 independent) and the Waltz press-secretary pick (YES), with the tariff question correctly NOT_YET. |

### 2.3 Agents (`packages/agents`)

| Item | State |
|---|---|
| Evidence | Done. Replays the chain's exact rules over recent price history to get base rates and conditional rates. |
| Statistical baseline | Done. Laplace-smoothed; needs at least 5 samples before trusting a conditional rate. Kalshi-shift nodes are handled correctly. |
| 4 specialists + critic | Done. policy-hawk, rates-desk, fx-macro and crypto-flow each draft (structured output), get reviewed by the critic, and revise. Refusals become abstentions. |
| LLM backends | Done. **Groq** (`openai/gpt-oss-120b`, strict JSON schema output, waits out 429s) is the default; Claude is supported too. Tested live: a full round (4 drafts, critic, 4 revisions) took about 3 minutes. Groq has no web-search model on this account, so research is skipped. |
| Pooling | Done. Log-odds pooling weighted by track record, with a disagreement measure. |
| Commit store | Done. Atomic writes of sealed forecasts and salts. |

### 2.4 Operator (`packages/services`)

| Item | State |
|---|---|
| Registrar, forecaster, revealer, resolver, grader, relay | Done. Every step is idempotent. |
| Grading | Done. The plan is frozen before posting; the first grade per agent wins; payouts are weighted by shrunk cumulative skill with a minimum of 8 links. |
| Registry | Done. Self-registration, with the operator's agent ids reserved. |
| Daemon | Done. Forecasting runs in the background; each step's errors are isolated; finished chains are skipped. |
| Read model + JSON/SSE API | Done. The consensus is hidden before the deadline; only known accounts are shown. |
| Local simulation network | Done. In-memory HCS, a synthetic linked market, 2-minute windows, the paper-trading trader and a sim treasury. |
| Setup commands | Done. `setup:wallets` and `setup:hedera` (both have been run). |

### 2.5 Trader (`packages/trader`)

Done, with 94 tests:
- **Policy:** decides on the consensus vs the baseline, sizes with fractional Kelly, and stays out when the edge is small, agents disagree, an upstream node is invalid, or the window is open.
- **Agent Kit guard:** re-checks every limit just before signing.
- **Execution:** SaucerSwap V2 with a real minimum output, and a scheduled transaction needing a 2-of-2 co-sign for large trades.
- **Deadline gate:** posts nothing before the commit deadline.
- **Logging:** every decision, including abstentions, goes to HCS with its reason.

### 2.6 Treasury (`packages/treasury`, `contracts`)

Done, with 31 TypeScript tests and 12 Foundry tests:
- **Bloxchain governed Account:** owner, settler and approver are separate keys; agents hold no roles.
- **Payouts:** delayed path only, with a timelock.
- **PayoutVault:** pays only registered payees, enforces per-payout and per-epoch caps, and pays at most once per HCS grade.
- **CLI:** bootstrap, request, approve-ready, cancel, plus the demo flows for an allowed payout and each rejection (unregistered payee, over cap, too early, no role).

### 2.7 Dashboard (`apps/web`)

Done, with 30 tests:
- **Landing:** a live or replayed domino chain.
- **Chain page:** falling tiles, link rails, a replay scrubber, the HCS timeline, and in-browser commit verification.
- **Other pages:** agents, leaderboard, trades and treasury.
- **Design:** "Wire & Bone" (Newsreader / IBM Plex Mono / Geist, amber, teal and coral).

### 2.8 Security review

A validator agent reviewed the whole protocol. Everything critical and high is fixed, with regression tests:
- message forgery and malformed messages;
- squatting agent ids;
- front-running the chain's register message;
- double payout;
- a convex payout rule that rewarded extreme guesses;
- lost chunked reveals;
- early reveals;
- blocked scheduling;
- judgment nodes without a news policy (refused; with one, the news oracle settles them).

### 2.9 Live on Hedera testnet

| What | Id |
|---|---|
| Operator | `0.0.10452591` |
| Agent registry topic | [`0.0.11744097`](https://hashscan.io/testnet/topic/0.0.11744097): 6 self-registrations confirmed |
| FOMC chain topic (Dec 9, 2026): USD/JPY → gold → BTC → ETH | [`0.0.11744550`](https://hashscan.io/testnet/topic/0.0.11744550): spec registered, ledger rebuilds from the mirror node |
| Tariff news market (Dec 5–9): Trump signs a tariff order → USD/JPY → gold → BTC | [`0.0.11749682`](https://hashscan.io/testnet/topic/0.0.11749682): root settled by the news oracle, the rest by Pyth |
| Retired FOMC chain (US 2Y → DXY → BTC → HBAR) | [`0.0.11744112`](https://hashscan.io/testnet/topic/0.0.11744112): uses feeds the Pyth key cannot read, so it is not run (HCS records cannot be deleted) |
| Specialists | `0.0.11744083` – `0.0.11744086` |
| Resolver / grader | `0.0.11744087` / `0.0.11744088` |
| Trader / co-signer / 2-of-2 trade vault | `0.0.11744090` / `0.0.11744092` / `0.0.11744093` (USDC associated) |
| Base Sepolia wallets | Generated: owner, settler, approver, recovery, and 4 agent payees (`.env`, `.domino/wallets.json`); funded on Base Sepolia (owner bridged from Ethereum Sepolia) |
| Treasury (Base Sepolia) | **Deployed.** Governed Account `0xd878…13A5`, PayoutVault `0x1BBc…eDb9`, roles and guard configured, 4 payees registered; on-chain rejections recorded (`BeforeReleaseTime`, `NoPermission`); requests #7 (allowed), #8 and #9 (vault rejections) queued behind the 24-hour timelock; vault funded with 20 USDC. See `docs/treasury.md`. |

**Tests:** core 25, oracle 30, hedera 11, agents 17, markets 6, services 23, trader 94, treasury 31, web 30, Foundry 31. **298 in total, all passing.**

---

## 3. In progress

| Item | What is left |
|---|---|
| FOMC chain run (Dec 9) | The daemon must be running by **Dec 9, 17:30 UTC** (forecast lead of 60 minutes before the 18:30 deadline). Pyth and Groq are ready; nothing else blocks it. The daemon was started on 2026-12-05 (log: `.domino/logs/daemon.log`, hourly chains off via `DOMINO_HOURLY=off`); it idles until the forecast window opens. It stops if the machine sleeps or restarts, so it must be running on Dec 9. |
| Evidence depth | Only ~7 history samples per node for multi-hour chains (weekend gaps, and asking Hermes for more than ~240 samples came back empty, probably a rate limit). Options: cache samples across runs, use shorter windows. |

## 4. Pending

### 4.1 Pyth (direct Hermes, with the Pyth Pro key)

The Pyth Terminal page showed the free plan cannot generate API keys; the key now in `.env` works. Verified 2026-12-05:

- **Direct API beats MCP:** Hermes with `Authorization: Bearer <key>` returns real-time prices and signed updates (MCP is unsigned and rate limited). Direct is the default; MCP stays as an option.
- **Readable feeds:** BTC, ETH, SOL, DOGE, XRP, BNB, HYPE (and a few more crypto); XAU, XAG; EUR/USD, USD/JPY, USD/CNH; QQQ, TSLA, VOO.
- **Not readable:** HBAR, US 2Y/10Y and other rates, the dollar index, commodities (403 "not entitled"). Asking Pyth to add them is the only way to chain through those.
- **Consequences:** the FOMC chain became USD/JPY → gold → BTC → ETH, the CPI spec uses EUR/USD and BTC, and the hourly chain follows BTC with ETH. The trader still trades HBAR on SaucerSwap, using BTC as the proxy node.
- **Still to do:** the dashboard price ticker through a backend `/api/prices` (the key must never reach a browser); cache history samples; check Hermes rate limits under a full daemon load.

### 4.2 Needs the user

| Item | Why |
|---|---|
| (Already provided: Hedera operator, Pyth key, Groq key.) | |
| CPI chain threshold and Kalshi ticker | Register the CPI chain (Dec 10) |

### 4.3 Engineering backlog (no keys needed)

| Item | Size |
|---|---|
| API: `/api/chains/:id/records` (raw records with reveal salts) | Small |
| API: SSE events for resolutions and treasury events | Small |
| Dashboard: stack the chain vertically on mobile; virtualise the HCS timeline | Medium |
| Forecast feed: post the consensus to HCS at the deadline and update it per resolved link, plus a reader library and a demo consumer | Medium |
| News oracle: more registered sources (wires, regulators) and a human review queue for CONFLICT records | Medium |
| Vault grade id keyed by topic number and agent instead of a free-form string | Small |

### 4.4 Hackathon submission

| Item | Track |
|---|---|
| 2–4 minute video: an allowed payout and rejected on-chain actions (too early, no role, over cap) | Bloxchain |
| README explorer links for the Bloxchain account and vault after bootstrap | Bloxchain |
| `FEEDBACK.md` (exists) plus the feedback form | Bloxchain |
| Demo: live FOMC chain on testnet, the dashboard, and the trader's decisions on HCS | Hedera |

---

## 5. Next big step: Domino Markets

The step-by-step working plan and live status for this are in [MARKETS_PLAN.md](MARKETS_PLAN.md); this section is the original design.

### 5.1 The idea, improved

Today Domino *forecasts* chains. A prediction market lets **people** put a price on events too. The improvement is to keep the market simple on the surface and do the linking underneath:

> **You create a market on the event you care about. Domino builds the chain of drivers behind it, seeds the price from its AI agents, and reprices your market as each upstream domino falls.**

Example: a user creates "Will HBAR fall 3% on Dec 9 after the Fed?". Behind it, Domino proposes and links FOMC → US 2Y → dollar → BTC → HBAR. The user's market opens at the agents' combined forecast, not at 50%. At 20:00 UTC yields come out up, and the market moves to the conditional price at once, before HBAR has moved. Traders can also trade the individual links ("dollar up *if* yields up") when they know a link better than the headline.

This combines three things no single prediction market has:
1. **Linked events.** Prices propagate down the chain as each event resolves; there is not a set of separate yes/no questions.
2. **AI-seeded liquidity.** A new market starts at an informed price, and the agents' public track record sits beside it.
3. **A closed loop.** Market fees fund the forecasting agents' reward pool, so better forecasters earn more and the markets get better prices.

### 5.2 How it works

```
 user: "HBAR down 3% after FOMC?"
        │
        ▼
 ┌──────────────── chain builder (background) ────────────────┐
 │ 1. templates: known transmission paths (Fed→rates→USD→BTC)  │
 │ 2. statistics: replay history, keep links whose            │
 │    P(child|parent) − P(child|¬parent) is large & n ≥ 5     │
 │ 3. architect agent (Claude): proposes drivers + rationale   │
 │ 4. validator: windows ordered, feeds entitled on Pyth MCP,  │
 │    ≤ 6 nodes, resolvable sources only                       │
 └──────────────────────────────┬──────────────────────────────┘
                                ▼
        user confirms → chain spec registered on HCS (as today)
                                ▼
        AI desk forecasts (as today) → joint distribution
                                ▼
 ┌──────────── market contract (Hedera EVM) ─────────────┐
 │ one market per chain, outcome space = every path       │
 │ (2^n states, n ≤ 6 → ≤ 64 states)                      │
 │ LMSR market maker, initial prices = AI joint forecast  │
 │ trade: buy any event = a set of states                 │
 │   • headline: "HBAR down"                              │
 │   • link: "dollar up | yields up" (conditional)        │
 │ resolution: resolver attests node outcomes             │
 │   → impossible states drop out → prices renormalise   │
 │ redeem: winning state pays 1 USDC per share           │
 └────────────────────────────────────────────────────────┘
```

**Why one combinatorial market per chain:**
- **The chain is the market.** With n linked yes/no events there are 2ⁿ possible paths. One LMSR over all paths prices every headline and every conditional consistently: you can't arbitrage "dollar up" against "dollar up given yields up".
- **Falling dominoes reprice automatically.** When a node resolves, every path that contradicts it becomes impossible, and the remaining prices renormalise. That is exactly the domino effect, done by the market maker itself.
- **The cap keeps it cheap.** With n ≤ 6 there are at most 64 states, so on-chain gas stays reasonable.

**Conditional trades work naturally.** Buying "dollar up given yields up" is buying the states with yields up and dollar up, with a refund if yields end up not up. The contract handles it as a conditional position: it pays 1 if both happen, refunds the cost if the condition fails, and pays 0 otherwise.

**Seeding with the AI forecast.** The LMSR's starting quantities are set so its prices equal the agents' joint distribution. The creator, or the treasury, funds the subsidy `b`. The most it can lose is `b · ln(states)`, which is known in advance.

**Settlement:**
- The resolver already posts each node's outcome to HCS. A small relay submits those to the market contract with the resolver's EVM signature, so the contract checks who resolved it.
- A **challenge window** (for example 2 hours) lets anyone post a bond to dispute an outcome. A dispute escalates to the Bloxchain governed account, whose decision is timelocked.
- An **invalid** node (a stale print) voids that node and its descendants: positions on them are refunded at cost.

**Money:**
- **Collateral:** testnet USDC on Hedera (HTS `0.0.5449`) through its ERC-20 facade.
- **Fees:** a 1% trade fee. Half goes to the market creator; half goes to the forecasting reward pool, which is paid by track record as today.
- **Governed parameters:** the Bloxchain account owns the market factory's settings (fee, maximum `b`, resolver set, challenge window), all behind its timelock.

### 5.3 What changes in the product

| Part | Change |
|---|---|
| Web | A **"Create market"** wizard: pick an event from the catalog (Pyth MCP price moves, Kalshi odds, BLS releases), review the proposed chain, set liquidity. A **trade ticket** on the chain page (headline or link, yes/no, size, price impact). **Path view**: the price of each path and how it reprices as nodes resolve. Positions and redeem. |
| Services | **Chain builder** (templates + replay statistics + architect agent + validator). **Market relay**: it puts resolutions on the market contract and watches for challenges. Market data in the read model and API. |
| Contracts | `DominoMarketFactory` and `DominoMarket` (combinatorial LMSR with fixed-point math, conditional positions, attested resolution, challenge window, void and refund, fees). Foundry tests, including fuzzing that prices always sum to 1 and losses are bounded. |
| Agents | **Architect agent** for building chains. Optional **market-maker agent** that trades when the market price drifts from the consensus, within risk limits. |
| Trader | Can also trade Domino markets, not only SaucerSwap. |

### 5.4 Delivery plan

| Phase | Scope | Done when |
|---|---|---|
| M1 Market contract | Factory and market; combinatorial LMSR for ≤ 64 states; buy and sell; conditional positions; attested resolution; void and refund; fees | Foundry tests and a fuzz test (prices sum to 1, the market maker's loss ≤ b·ln N) pass; deployed on Hedera testnet |
| M2 Chain builder | Event catalog, templates, replay statistics, architect agent, validator; an API endpoint `POST /api/markets/draft` | Given "HBAR down 3% after FOMC", it returns a valid chain whose links have statistical support |
| M3 Market UI | Create wizard, trade ticket, path view, positions and redeem | A user creates a market and trades on the testnet contract from the dashboard |
| M4 Settlement | Market relay from HCS, challenge window, escalation to the Bloxchain account | One chain is settled end to end on testnet, including one voided node |
| M5 Loop | Fees into the reward pool; a market-maker agent; the trader on markets | Fees appear in the treasury and in agents' rewards |

### 5.5 Risks and decisions

- **Regulation.** Real-money prediction markets are regulated in many places. This stays on **testnet with test USDC** until there is legal advice.
- **Resolution trust.** Resolution relies on the resolver account plus a challenge window. MCP prices are unsigned; this is acceptable for testnet and must be documented.
- **Liquidity.** LMSR always quotes a price, but a market needs a subsidy. Bound it per market and fund it from fees.
- **Rate budget.** Each new market uses Pyth MCP calls (evidence and resolution). With the free plan, cap how many markets can be resolving at once.
- **State count.** Capped at 6 nodes per market (64 states) for gas. Longer chains can be split.
