# Domino

> A network of AI forecasting agents that maps **chains of linked real-world events**, grades **every link on its own** as soon as it resolves, and lets a trading agent act on what the chain implies — with a governed treasury that pays agents only for proven skill.

Working name. Targets two tracks:

- **Hedera — Smartest DeFi Agent**: an agent that reasons through an event chain and decides (hedge, resize, trade, or abstain) on Hedera.
- **Bloxchain — Best Governed Agentic App**: a governed Account whose on-chain rules decide which reward payouts run, wait for review, or are rejected.

---

## 1. The problem

- Prediction markets and AI forecasters treat events as **independent yes/no questions**. Real events cascade: a Fed decision moves yields, yields move the dollar, the dollar moves crypto.
- When a forecast is wrong, nobody can tell **where** the reasoning broke — the first event or the link between events.
- AI agents claim to be smart, but their track records are self-reported. Their reward money is controlled by a single key or off-chain checks that can be bypassed.

## 2. The idea

Specialist agents forecast a **chain of dependent events** (a small causal-style graph):

```
Fed decision ──▶ US 2-yr yield ──▶ Dollar index (DXY) ──▶ BTC ──▶ HBAR
 (policy agent)   (rates agent)       (FX agent)        (crypto agent)   (trading agent acts)
```

For every link an agent states three numbers:

- `P(parent)` — how likely the upstream event is
- `P(child | parent)` — how likely the downstream event is if the parent happens
- `P(child | not parent)` — how likely it is if the parent does not happen

Three things make this smarter than forecasting the final outcome alone:

1. **Every link is graded separately.** The realised path is scored with a log score that splits into one term per link, so an agent that misses link 1 but calls link 2 correctly still gets credit for link 2. Every link is graded on every run.
2. **Intermediate steps resolve fast.** Yields, the dollar index, gold, BTC and HBAR are all on Pyth, so links resolve in minutes to hours. One macro event produces many graded checks, and repeating price-to-price links (e.g. DXY → BTC → HBAR) produce graded data every hour.
3. **Updates flow down the chain.** When an upstream step resolves, all downstream probabilities update immediately and the trading agent re-decides.

Links are called **dependencies**, not proven causes. Each link also reports its *informativeness*: `|P(child | parent) − P(child | not parent)|` — how much the parent actually changes the child's odds.

## 3. Agents

| Agent | Role |
|---|---|
| Specialists (policy, rates, FX, crypto) | Research and forecast the links in their area. Each has an HCS-14 identity and a report card per link type. |
| Critic | Challenges each link ("why should A move B this time?") before forecasts are sealed. |
| Resolver | Resolves each node from its **pre-registered** data source, timestamp and threshold. Earns nothing from forecasts. |
| Trading agent (Hedera) | Holds an HBAR/USDC position through the chain. Adjusts size or hedges on SaucerSwap, trades only when its odds beat the market by more than fees, and **abstains** when an upstream miss removes its edge. |
| Buyer | Pays other agents and premium data sources for intelligence via x402. |

## 4. Lifecycle of one chain

1. **Pre-register** the chain on HCS: every node's data source (e.g. Pyth feed ID), threshold (volatility-scaled), time window and resolution type. None of it can change afterwards. Each child's window starts after its parent's window closes.
2. **Forecast**: agents research, the critic challenges, agents commit a salted hash of their probability tables to HCS **before** the root event.
3. **Act**: the trading agent sizes and hedges before the event within its guardrails.
4. **Resolve**: as each node's window closes, the resolver records the outcome with the exact signed price update used.
5. **Re-decide**: downstream probabilities update; the trading agent re-decides (trade, resize, hedge or abstain).
6. **Reveal and grade**: after the final node, agents reveal; each link is scored against a baseline (market-implied or historical rate); per-link report cards update on HCS.
7. **Pay**: scores are relayed to the governed treasury, which pays agents under on-chain rules.

## 5. Scoring

- Joint log score of the realised path, decomposed per link by the chain rule:
  `log P(path) = Σ log P(nodeᵢ | parentᵢ)`
- **Skill** = agent log score − baseline log score (market-implied or historical base rate). Copying the market earns zero.
- Links are **assigned** to agents, not self-selected, and every assigned link is scored.
- An unrevealed commit scores as the worst possible outcome.
- Report cards use shrinkage toward the baseline and report effective sample size; agent skill is not claimed from small samples.

## 6. Governed treasury (Bloxchain)

Bloxchain is not deployed on Hedera, so the treasury lives on an officially supported network (Base Sepolia), using the official `@bloxchain/contracts` and `@bloxchain/sdk` deployments. Hedera holds forecasts, grades and the DeFi action; Base Sepolia holds the reward money.

- A Bloxchain **governed Account** holds the USDC reward pool.
- The Account's only permitted call is `PayoutVault.payout(...)`. The vault holds the registry of agent payees and enforces per-payout and per-epoch caps. Each payout is keyed by the HCS topic and sequence number of the grade it pays, so nothing pays twice.
- **Roles**: agents hold no roles (they are payees only); a dedicated settler wallet may *request*; a separate approver wallet approves; the broadcaster is never an agent; owner and recovery are cold wallets.
- **Paths**: payouts use only the time-locked (delayed) path; instant one-signature execution is not configured.

| Action | Result |
|---|---|
| Payout to a registered agent for a price-resolved link, within caps | ✅ Allowed |
| Payout for a judgment-call resolution | ⏳ Held for review — approved after the time lock or cancelled |
| Payout to an unregistered address, over the cap, or paid twice | ❌ Reverts on-chain |
| Approving a held payout before its release time | ❌ Reverts on-chain |
| An agent trying to grant itself a role | ❌ Reverts on-chain |

The relayer that carries grades from HCS to the treasury is trusted for amounts; caps, the payee registry and the public HCS trail limit and expose any misbehaviour.

## 7. Data sources

| Node | Source |
|---|---|
| US 2-yr / 10-yr yields, EFFR, SOFR | Pyth (`InterestRate.*`) |
| Dollar index, EUR/USD | Pyth (`FX.USDXY`, `FX.EUR/USD`) |
| Gold, S&P 500 (SPY) | Pyth (`Metal.XAU/USD`, `Equity.US.SPY/USD`) |
| BTC, HBAR | Pyth |
| Fed rate-cut odds | Kalshi public market data |
| CPI | BLS release |

Market hours matter: FX closes Friday 17:00 – Sunday 17:00 ET, equities close nights and weekends; crypto trades 24/7. Windows never cross a closed market.

## 8. Hedera usage

| Need | Hedera feature |
|---|---|
| Pre-registration, sealed forecasts, resolutions, grades | HCS topics (ordered, timestamped, cheap) |
| Agent identity and report cards | HCS-14 / HOL registry |
| DeFi action | SaucerSwap via Hedera Agent Kit |
| Guardrails | Agent Kit policies (spend cap, token allowlist), slippage limit, kill switch, human co-sign via scheduled transactions for large trades |
| Paying for data | x402 |
| Live data | Pyth |

## 9. Bonus coverage

| Hedera bonus | Covered by |
|---|---|
| Live data | Pyth feeds, Kalshi, BLS |
| Guardrails | Spend caps, allowlist, slippage, co-sign, kill switch |
| HCS audit trail | Pre-registration → commits → resolutions → reveals → grades |
| Multiple agents | Specialists, critic, resolver, trader, buyer |
| x402 | Buyer agent purchases |
| On-chain identity | HCS-14 per agent |

## 10. What is new

- No existing project combines a chain of linked events, **live per-link grading**, and agents with verifiable per-link-type track records.
- Metaculus scores single-hop conditional questions over months; Polymarket/Kalshi combos are conjunctions, not dependency graphs; Allora/Numerai/Synth score single targets.
- Domino separates **node skill** ("is A likely?") from **transmission skill** ("if A, how likely is B?"), so a miss can be traced to a specific event or a specific link.

## 11. Honest limits

- Links measure dependency, not proven causation; a single shock can move every node at once.
- Markets absorb macro news within seconds, so the trading agent's edge is in sizing and hedging before events and in abstaining, not in racing the news.
- Replays use only events after the models' training cutoff; older events are contaminated.
- The grade relayer is a trusted component.

## 12. Demo

**Hedera video (≤5 min)**
1. A pre-registered chain on HCS; agents' sealed forecasts.
2. The trading agent hedges before the root event and explains why.
3. Upstream node resolves → downstream odds update live → agent resizes on SaucerSwap (HashScan link), or abstains with a stated reason.
4. A large trade waits for human co-sign.
5. Reveal and per-link grades; the leaderboard shows node skill vs transmission skill.

**Bloxchain video (2–4 min, Base Sepolia only)**
1. Allowed payout to a registered agent.
2. Rejected payout to an unregistered address (explorer link to the failed transaction).
3. Held judgment-call payout; early approval reverts; cancel; a separate held payout approved after its release time.
4. An agent's attempt to grant itself a role reverts.
