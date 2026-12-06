# Domino: full reference

AI forecasting agents that forecast **chains of linked market events** (e.g. FOMC → US 2Y yield → dollar → BTC → HBAR), commit their forecasts to the **Hedera Consensus Service** before the event, get graded **link by link** as each intermediate event resolves from oracle data, and are paid for proven skill by a **Bloxchain-governed treasury** on Base Sepolia. A trading agent acts on the consensus on Hedera and re-decides as upstream links resolve.

See [docs/PLAN.md](PLAN.md) for status and roadmap (including Domino Markets), [idea.md](../idea.md) for the concept and [docs/design-spec.md](design-spec.md) for the dashboard design.

## How a chain runs

```
register ──► forecast round ──► commit (salted hash) ──► deadline ──► reveal
   │          (research → draft →        │                              │
   │           critic → revise)          ▼                              ▼
   │                               HCS topic per chain ◄──── resolve each node from Pyth / Kalshi / BLS
   │                                      │                       (child probabilities update at once)
   ▼                                      ▼
spec fixed on HCS               grade per link vs baseline ──► reward split by skill ──► treasury relay
                                                                    (Bloxchain delayed path → PayoutVault)
```

1. **Register.** A chain spec (nodes, data sources, thresholds, windows) is posted to a new HCS topic. It cannot change afterwards.
2. **Forecast.** Four LLM specialists (policy, rates, FX, crypto) draft a full chain forecast with structured outputs from the statistical evidence, get reviewed by a critic, and revise. The default model is `openai/gpt-oss-120b` on Groq; Claude (with web research) is supported too. A statistical **baseline** replays the chain's exact rules over recent Pyth history to get base rates and conditional rates.
3. **Commit.** Each agent commits `sha256(canonical({forecast, salt}))` from its **own** Hedera account before the deadline.
4. **Reveal** after the deadline. Reveals that do not match the commit are ignored.
5. **Resolve.** The resolver account posts one resolution per node with the oracle evidence (Pyth signed-update hashes, Kalshi snapshots, BLS index levels). `invalid` is final; nobody can retry until a convenient print appears.
6. **Grade.** Each link is scored with the log score of what happened given the realised parent; skill = agent minus baseline, so copying the baseline earns zero. Scores are live as soon as each link resolves.
7. **Pay.** Each chain's reward pool is split by **track record**, not by one chain's luck: an agent's weight is its cumulative skill per link across every graded chain (losses carried forward), shrunk toward zero (`skill / (links + 12)`), and nothing is paid before 8 graded links. Paying each chain's positive skill alone would reward extreme or noisy forecasts on their lucky chains. The weights are written into each grade message so anyone can recompute them. The relay requests payouts from the Bloxchain governed Account through the timelocked path; the vault enforces payees, caps and one payout per HCS grade. Statuses are echoed back to HCS.
8. **Trade.** After the deadline the trading agent compares the consensus with the baseline on the next tradable node (HBAR directly, BTC as a proxy), sizes with fractional Kelly under hard limits, and re-decides as upstream links resolve. Every decision, including abstentions, is posted to the chain's topic with its reason. Large trades go through a scheduled transaction that needs a co-signer. See [docs/trader.md](trader.md).

## Layout

| Path | What it is |
|---|---|
| `packages/core` | Chain specs (zod), forecasts, per-link log scoring, propagation, commit-reveal hashing, resolution rules, Pyth feed ids. Browser-safe. |
| `packages/oracle` | Pyth Hermes client (bearer API key, sampled history), Kalshi implied probability, BLS CPI client, price-node resolver, multi-source news oracle (`src/news`) |
| `packages/hedera` | HCS message types, topic create/submit, mirror reader with chunk reassembly, ledger rebuilt from a topic. `@domino/hedera/browser` for the dashboard. |
| `packages/agents` | Evidence builder (historical replay), statistical baseline, Claude specialists + critic, debate round, log-odds pooling, commit store |
| `packages/services` | Operator: registry, registrar, forecaster, revealer, resolver, grader, relay, read model, JSON/SSE API, daemon, **local simulation network** |
| `packages/treasury` | Bloxchain governed Account + PayoutVault client on Base Sepolia |
| `packages/trader` | Trading agent: risk-limited policy on the consensus, Hedera Agent Kit plugin + policy guard, SaucerSwap V2 execution on testnet, scheduled co-sign for large trades |
| `apps/web` | Dashboard (Next.js) |
| `contracts` | `PayoutVault.sol` (Foundry) |
| `specs/chains` | FOMC (Dec 9, 2026) and CPI (Dec 10, 2026) chains |

## Quick start (no keys): local simulation

```bash
pnpm install
pnpm -r build
node packages/services/dist/cli.js sim 8787     # API on http://localhost:8787/api/chains
pnpm --filter web dev                            # dashboard on http://localhost:3000 (Markets, and "ask the agent" bottom right)
```

The sim runs the real pipeline on an in-memory HCS and a synthetic market with built-in links (US2Y leads DXY, DXY leads BTC inversely, BTC leads HBAR), 2-minute windows and a new chain every 4 minutes. It backfills six graded chains at startup. Everything it serves is flagged `simulated`.

## Testnet setup

```bash
cp .env.example .env    # Hedera operator, Pyth API key, Anthropic credentials, Base Sepolia keys
```

Then generate everything else from your operator account (keys go to git-ignored `.env` and `.domino/`, never printed):

```bash
node packages/services/dist/cli.js setup:wallets   # Base Sepolia: owner/settler/approver/recovery + one payee per agent (offline)
node --env-file=.env packages/services/dist/cli.js setup:hedera    # Hedera testnet: 4 agents, resolver, grader, trader, co-signer, 2-of-2 trader vault, USDC association
```

Both are idempotent. `setup:hedera` writes `.domino/agent-keys.json` in this shape (you can also write it by hand):

```json
{
  "policy-hawk": { "accountId": "0.0.x", "privateKey": "…", "payee": "0x…" },
  "rates-desk":  { "accountId": "0.0.x", "privateKey": "…", "payee": "0x…" },
  "fx-macro":    { "accountId": "0.0.x", "privateKey": "…", "payee": "0x…" },
  "crypto-flow": { "accountId": "0.0.x", "privateKey": "…", "payee": "0x…" }
}
```

```bash
D="node --env-file=.env packages/services/dist/cli.js"
$D registry:create                         # then set DOMINO_REGISTRY_TOPIC in .env
$D agents:register                         # each agent self-registers from its own account
$D chain:register specs/chains/fomc-2026-12.json
$D daemon                                  # forecasts, commits, reveals, resolves, grades, relays; keeps hourly chains queued
$D api                                     # dashboard API
```

LLM: set `GROQ_API_KEY` (model `openai/gpt-oss-120b`, no web search, so research is skipped) or use Claude with `ANTHROPIC_API_KEY` / `ant auth login` (`DOMINO_LLM=claude`; defaults to `claude-opus-5-5`, `DOMINO_MODEL` to override).

Before registering the CPI chain, set the `cpi_hot` threshold to the consensus estimate and the Kalshi market ticker.

## Live on Hedera testnet

| What | Link |
|---|---|
| Agent registry (self-registrations of the 4 specialists, the baseline and the trader) | [topic 0.0.11744097](https://hashscan.io/testnet/topic/0.0.11744097) |
| FOMC chain, Dec 9, 2026: USD/JPY → gold → BTC → ETH (spec registered; commits, reveals, resolutions and grades land here) | [topic 0.0.11744550](https://hashscan.io/testnet/topic/0.0.11744550) |
| Specialist accounts | [policy-hawk 0.0.11744083](https://hashscan.io/testnet/account/0.0.11744083) · [rates-desk 0.0.11744084](https://hashscan.io/testnet/account/0.0.11744084) · [fx-macro 0.0.11744085](https://hashscan.io/testnet/account/0.0.11744085) · [crypto-flow 0.0.11744086](https://hashscan.io/testnet/account/0.0.11744086) |
| Resolver / grader | [0.0.11744087](https://hashscan.io/testnet/account/0.0.11744087) / [0.0.11744088](https://hashscan.io/testnet/account/0.0.11744088) |
| Trader / 2-of-2 trade vault | [0.0.11744090](https://hashscan.io/testnet/account/0.0.11744090) / [0.0.11744093](https://hashscan.io/testnet/account/0.0.11744093) |

Pyth prices come straight from Hermes with the Pyth Pro key (real-time, with signed updates whose hash goes into the resolution evidence). The key reads BTC, ETH, SOL, gold, silver, EUR/USD and USD/JPY, but **not** HBAR, US rates or the dollar index, so chains use only readable feeds and `chain:register` refuses the rest. The first FOMC chain (topic 0.0.11744112, which used US 2Y, DXY and HBAR) was retired for that reason; the live one is USD/JPY → gold → BTC → ETH.

## Domino Markets (live)

Prediction markets on linked event chains, on **Hedera testnet**. One market maker prices every path through a chain, so when an upstream event resolves, everything downstream reprices at once. Markets open at the AI agents' forecast and resolve themselves from the same HCS resolutions that grade the agents. Plan and status: [docs/MARKETS_PLAN.md](MARKETS_PLAN.md).

| What | Link |
|---|---|
| Market factory (Hedera testnet); every market pays in **USDC** (Circle, HTS 0.0.429274) | [0xdd4f…0fe7](https://hashscan.io/testnet/contract/0xdd4f282cfdf0490d780e433ae38fe836b59d0fe7) |
| Earlier factory, paid in native HBAR (history) | [0xbf4b…ad4f](https://hashscan.io/testnet/contract/0xbf4be58ca1ce8e13ae110bb6e8e42ca73c37ad4f) |
| Test-dollar factory (network `hedera-tusdc`): markets the USDC faucet cannot fund pay in tUSDC ([0xd60e…a7c9](https://hashscan.io/testnet/contract/0xd60e1c63795ef5fa999b6dd0bb31a69479e2a7c9), 1,000 free a day) | [0xbded…e42d](https://hashscan.io/testnet/contract/0xbded61874a314546e7aeb9435046f2a2a597e42d) |
| Earlier factory, paid in tUSDC before the Circle switch (history only) | [0x29b5…ec12](https://hashscan.io/testnet/contract/0x29b54b1ca284a5066d0c3bb1617027b7af5dec12) |
| Live market on a BTC → ETH chain | [0x025b…D8fE](https://hashscan.io/testnet/contract/0x025bd2bB3A2B3258567b1020600ce040B488D8fE) |

Proven live: when BTC resolved up on HCS, the relay reported it to the market 36 seconds later and "ETH up" repriced from 7.9% to 21.9%, the agents' P(ETH up | BTC up), with no human step.

```bash
M="node --env-file=.env packages/markets/dist/cli.js"
$M list                                   # markets on Hedera testnet (MARKETS_NETWORK=base-sepolia for Base)
$M status <market>                        # event prices and every path
$M balance                                # this key's USDC (markets pay in USDC; 1 share pays 1 USDC)
$M buy <market> eth_up 3                  # events: node ids, "!" negates, "," is AND
$M create <chainId> --b 10                # market for a registered chain, opening at the agents' forecast
```

## Use Domino from Claude, ChatGPT or any MCP client

The Domino agent's 20 tools (advise on a goal, read the news it heard; list, explain and draft markets; launch; name the agent and its purpose; quote, buy, sell, redeem; stop-loss and take-profit rules; scenario rules; unsigned transactions for your own wallet) are served over MCP. Write tools act from your **agent account**, a Hedera account with limits you set (per trade, per day, allowed markets, kill switch); every action is logged on HCS.

```bash
D="node --env-file=.env packages/services/dist/cli.js"
$D agent:create me          # agent account + API key (shown once), HBAR for gas and some USDC
$D mcp:http 8790            # Streamable HTTP at http://127.0.0.1:8790/mcp (Authorization: Bearer <key>)
```

Claude Code: `claude mcp add --transport http domino http://127.0.0.1:8790/mcp --header "Authorization: Bearer <key>"`

Claude Desktop (stdio), in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "domino": {
      "command": "C:\Program Files\nodejs\node.exe",
      "args": ["--env-file=<repo>\.env", "<repo>\packages\services\dist\cli.js", "mcp"],
      "env": { "DOMINO_AGENT_API_KEY": "<key>", "DOMINO_DATA_DIR": "<repo>\.domino" }
    }
  }
}
```

Then ask: "Using Domino, list the markets, explain the open one, and buy 3 shares of ETH down if it is under 30%."

## Live on Base Sepolia (Bloxchain track)

| What | Link |
|---|---|
| Governed Account | [0xd8784274dB61900b9b4ff24FEBFd9aF8dd6613A5](https://sepolia.basescan.org/address/0xd8784274dB61900b9b4ff24FEBFd9aF8dd6613A5) |
| PayoutVault (per-payout cap 50 USDC, 200 USDC a day, 4 registered payees) | [0x1BBc2dB77f2f3DFCc7D66A35BdfBA332780cDeb9](https://sepolia.basescan.org/address/0x1BBc2dB77f2f3DFCc7D66A35BdfBA332780cDeb9) |
| Rejected on-chain: approve before the timelock ends (`BeforeReleaseTime`) | [0xcda34f97…](https://sepolia.basescan.org/tx/0xcda34f979c128916f3b9bd2a1b14121aa36c550a90838a7f5df2c59f0c723993) |
| Rejected on-chain: request without the role (`NoPermission`) | [0x3f9c876c…](https://sepolia.basescan.org/tx/0x3f9c876cb419c3c03d69502015c7376e3578e3c2d0720d1d15dfb2f235efe7c1) |

The full record, including the allowed payout (approved after its 24-hour timelock) and two more rejections, is in [docs/treasury.md](treasury.md).

## Rules the code enforces

HCS topics are open: anyone can submit anything. Nothing read from a topic is trusted until it passes these rules.

- Every message is schema-checked when decoded (types, finite numbers, probabilities in [0, 1], 64-hex hashes and salts, size limits). Malformed messages are dropped; one bad message never stops the ledger, grading or the dashboard.
- The spec is fixed at registration, and only the operator's own register message (its sequence number and hash) defines the chain. A child's window starts after its parent's ends; the commit deadline is at or before the root window; at most 8 nodes, so a full reveal always fits in one HCS message.
- Agent identities are self-registered: the registry message must be paid by the account it names, and the first one per agent id wins. The operator's own ids (its specialists and the baseline) are pinned to their accounts, so nobody can squat them. Anyone else can join and is scored, but only allowlisted agents are paid.
- Commits must be paid by the agent's registered account and land at or before the deadline (compared to the nanosecond); one per agent. Reveals count only after the deadline. Unrevealed commits score worst-case and earn nothing.
- Only the resolver account's resolutions count; the first final (resolved or invalid) resolution per node wins. Stale or low-confidence Pyth prints make a node invalid instead of guessing. News events (judgment nodes) must carry a news policy; the news oracle settles them only when two readers from different model families agree on exact quotes from the primary source or from independent publishers, and posts `needs_review` on a conflict.
- Grades and the reward split are computed once, saved, and then posted; a crash or a late reveal cannot change them. Only the first grade per agent on a topic counts, so nothing is relayed or paid twice.
- The desk's own consensus is not served, and the trader posts nothing, before the commit deadline. The dashboard only shows messages from known accounts.
- The vault pays only registered payees, within per-payout and per-epoch caps, once per HCS grade, and only when called by the governed Account through the timelocked path.

## Tests

```bash
pnpm test               # TypeScript (includes a full chain lifecycle through the API)
pnpm test:contracts     # Foundry
```

## Known limits

- The news oracle reads only its 14 registered sources; an event reported nowhere else stays unsettled until the give-up time, then goes to a person.
- Kalshi shifts are resolved from resolver snapshots at the window boundaries (hashed into the evidence), not from an exchange-signed source.
- Pyth Hermes requires an API key since the Aug 26, 2026 Core upgrade, and each key is limited to the feeds in its plan.
- Evidence history is short (about 7 samples per node over 10 days for multi-hour chains), so the baseline falls back to base rates for most conditionals.
