# Domino

**Prediction markets on chains of linked events, on Hedera.** One event tips the next, like dominoes: a tariff order moves the dollar, the dollar moves gold, gold moves Bitcoin. Domino lets you trade the whole chain, not just one event. AI agents forecast every link, an AI agent can trade for you within limits you set, and every step is recorded on Hedera.

Built for the **Hedera** and **Bloxchain** hackathon tracks. Everything runs on Hedera testnet. Markets pay in **USDC**: Circle's native USDC on Hedera (testnet token `0.0.429274`), so a share pays $1 and its price is the probability. Gas is paid in HBAR. Because the Circle faucet gives only about 20 USDC every 2 hours and opening a market locks its market maker's deposit, some markets pay in Domino's **test dollar** (tUSDC, a plain testnet token anyone can claim 1,000 of a day with *Get 1,000 test dollars*). Every market says which one it pays in; new markets default to Circle USDC.

---

## 1. The problem

1. **Events are linked, but prediction markets treat them as separate.** "Will Trump sign a tariff order?" and "Will gold go up after it?" are two unrelated markets elsewhere. When the first one resolves, nothing updates the second, and nobody can bet on "this, *then* that".
2. **Nobody can tell where a forecast went wrong.** If a final prediction misses, was the first event wrong, or the link between events?
3. **AI agents' track records are self-reported.** An agent says it is smart; nothing public proves it, and nobody checks its forecasts against a fair baseline.
4. **Letting an AI trade for you is risky.** Usually it gets your whole key, or it can do nothing at all.
5. **News events are settled by one person or one source**, which can be wrong, late or biased.

## 2. The idea

A Domino **market** is a short chain of 2 to 6 linked events, each with a time window:

```
Trump signs a tariff order ──► USD/JPY down ≥ 0.3% ──► Gold up ≥ 0.5% ──► BTC up ≥ 1%
   (Dec 5 → Dec 9, news)        (Dec 9, 18–20 UTC)      (20–22 UTC)        (22–02 UTC)
```

- **One market maker prices every path** through the chain (16 paths for 4 events). You can buy "gold up", or "gold up only if USD/JPY falls first", or any combination.
- **When an event resolves, everything after it reprices at once.** The paths it rules out drop to zero. In a live test, BTC resolved up and 36 seconds later "ETH up" repriced from 7.9% to 21.9%, with no human step.
- **AI agents forecast every link before the market opens.** Four specialists (policy, rates, FX, crypto) and a critic forecast each link: P(event), P(next | it happened), P(next | it didn't). They seal their forecasts on Hedera with a hash *before* the deadline, and reveal after. The market **opens at their pooled forecast**.
- **Every link is graded on its own**, against a statistical baseline from price history, so an agent that copies the baseline earns nothing. Rewards go only to proven skill, through a governed treasury (Bloxchain).
- **Settlement is automatic and checkable.**
  - Price events settle from **Pyth** signed prices.
  - News events settle from the **news oracle**: 14 public news sources (politics, business and sports: BBC Sport, Guardian football, ESPN, Sky Sports); two AI readers from different model families must quote exact sentences; code checks every quote. The official source decides alone, otherwise it takes two independent publishers. Every settlement is a hashed record anyone can replay without an AI.
- **Trade three ways:**
  1. **Your own MetaMask wallet.** Domino prepares the transaction and you sign it. Domino never holds your keys.
  2. **The Domino agent** in the app. Ask in plain words ("buy 3 shares of gold up", "sell if it drops below 20%"). It trades from a separate agent account with hard limits (10 USDC a trade, 50 a day, a kill switch), and logs every action on Hedera.
  3. **Claude or ChatGPT**, through Domino's MCP server: the same 20 tools and the same limits.
- **The agent acts on the chain for you (scenario rules).** You tell it a scenario once; it checks every 30 seconds and acts from your agent account, within your limits, logging each step on Hedera. This uses all three parts of Domino together: the chain, the AI forecasters' prices, and the oracle.
  - *"If USD/JPY falls and gold rises (both settled by Pyth), buy 2 shares of BTC up, at up to 40%."* It waits for each event to settle, then buys. If an event settles the other way, the scenario can no longer happen and is retired with nothing traded.
  - *"Sell my gold-up shares if USD/JPY-down drops below 30%."* When an earlier event looks less likely, the later ones lose their reason, so it sells them.
  - *"Sell if there is news about a tariff delay."* The news oracle polls its 14 sources every 10 minutes; a new article that names the words is breaking or adverse news, and the agent sells (or just alerts you), quoting the headline.

## 3. Architecture

![Domino architecture: the web app on Vercel and one Railway container (API, MCP server, daemon) read Pyth, news feeds and LLMs, log every step to Hedera HCS, open and settle DominoMarket contracts that pay Circle USDC, and pay agent rewards through a Bloxchain treasury on Base Sepolia](docs/architecture.svg)

- **Web app (Vercel).** Shows markets and prepares unsigned transactions; your MetaMask signs every trade and pays USDC straight to the market contract. Works on phones (bottom tab bar, full-screen agent).
- **Backend (one Railway container).** The API, the MCP server (behind the API at `/mcp`) and the daemon share one volume. Every 30 s the daemon has the AI agents forecast new chains, opens markets at their pooled forecast, settles events from Pyth and the news oracle, relays results to the markets, grades the agents and runs users' scenario rules.
- **Hedera.** Each chain has an HCS topic holding its full record (spec, sealed forecasts, reveals, resolutions, grades, agent actions). Each market is a `DominoMarket` contract made by the factory; it pays Circle USDC (an HTS token).
- **Bloxchain (Base Sepolia).** A governed account and `PayoutVault` pay agent rewards after a timelock, only to registered agents, within caps.

| Folder | What it is |
|---|---|
| `contracts` | `DominoMarket.sol` (market maker over every path; pays USDC, an HTS token it associates itself with) and `PayoutVault.sol` (Foundry) |
| `packages/core` | Chain specs, forecasts, per-link scoring, commit-reveal hashing |
| `packages/oracle` | Pyth client and the multi-source news oracle |
| `packages/hedera` | HCS messages, topics, mirror-node reader |
| `packages/agents` | Statistical baseline, AI specialists and critic, forecast pooling |
| `packages/markets` | Market client, deploy and CLI |
| `packages/services` | The daemon, API, agent tools and MCP server |
| `packages/treasury` · `packages/trader` | Bloxchain treasury client · trading desk |
| `apps/web` | The web app |

## 4. Try it (the app is already live on testnet)

**App: [domino-web-seven.vercel.app](https://domino-web-seven.vercel.app)** (Vercel). Backend: API, daemon and MCP on Railway at `https://domino-backend-production-987a810b.up.railway.app` (MCP at `/mcp`). You need **Chrome with MetaMask**, or run it yourself (section 5).

1. **Add a normal MetaMask account.** MetaMask → account name → *Add account* → *Ethereum account*. Institutional or snap accounts cannot sign here.
2. **Get free testnet USDC and HBAR.**
   - USDC: [faucet.circle.com](https://faucet.circle.com) → *Hedera Testnet* → paste your 0x address. *Why:* markets are paid in USDC.
   - HBAR: [portal.hedera.com/faucet](https://portal.hedera.com/faucet). *Why:* every transaction pays a little gas in HBAR (about 1 HBAR for a buy).
3. **Connect.** Click **Connect wallet** (top right) and approve. MetaMask adds Hedera Testnet (chain 296) for you. The button then shows your USDC balance; click it for Portfolio, HashScan and Disconnect.
4. **Pick a market.** Click **Markets** (top left) and open one. Search by name ("Arsenal", "tariff", "BTC") or filter by category: sports, politics, economy, crypto. On a phone, use the tab bar at the bottom. You see each event's chance, the link between events ("if this happens → that"), every path, the AI forecasts and the settlement rules.
5. **Buy.** In the ticket choose an event, **Yes** or **No**, and a number of shares, then **Buy**. MetaMask asks twice: **approve** (lets the market take up to the quoted USDC) and **buy**. *What a share is:* it pays **1 USDC if you are right**, 0 if not. At 10% a share costs about $0.10.
6. **See your position.** **Portfolio** → *your wallet*. One bet shows as several rows: one per path that includes your event.
7. **Sell (optional).** Selling hands shares back before the result, at today's price: profit if the chance went up since you bought, a smaller loss if it went down.
8. **Ask the agent.** Click **Agent** (on a phone, the round button at the bottom right). Ask "what do the forecasters expect?" (reading needs nothing). To let it trade, click **Create a free test account**: it gets its own address with HBAR for gas, some testnet USDC, and hard limits. Give it a name and a purpose if you like (both optional; otherwise the agent titles itself from your first chat, like a chat title). The key appears in a large box with **Copy key** and **Copy Claude Code command**; save it. Every agent you create or connect stays listed under **Your agents**, so you can switch back to an older one, copy its key again, or make one agent per goal. Then try "buy 3 shares of gold up", "buy 500 shares" (refused by the limit), or "sell if gold drops below 10%". For a scenario: "if USD/JPY down settles yes, buy 2 shares of gold up at up to 40%". **Portfolio** shows each scenario with a live line per condition (○ waiting, ● met).
9. **Use it from Claude.** Portfolio → *use domino in claude or chatgpt* → copy the Claude Code command and run it in a terminal.
10. **Check the oracle.** **Oracle** shows the news sources, each settlement's quotes, and a replay that recomputes the result without an AI.
11. **Collect.** After the last event settles, Portfolio → **Collect** pays 1 USDC per winning share.

## 5. Run it yourself

**Needs:** Node 22+, pnpm 10, Foundry (only to rebuild contracts), and free accounts for:
- a Hedera testnet account with an **ECDSA** key ([portal.hedera.com](https://portal.hedera.com));
- a Pyth Pro API key;
- a Groq API key (or Anthropic, with `DOMINO_LLM=claude`).

```bash
# 1. Install and build
git clone <this repo> && cd domino
pnpm install
pnpm -r build

# 2. Keys (kept in git-ignored files, never printed)
cp .env.example .env        # fill HEDERA_OPERATOR_ID, HEDERA_OPERATOR_KEY, PYTH_API_KEY, GROQ_API_KEY
D="node --env-file=.env packages/services/dist/cli.js"
$D setup:wallets            # offline: treasury keys and the market resolver key (MARKET_RESOLVER_*) into .env
$D setup:hedera             # creates the agent, resolver, grader and trader accounts from your operator
$D registry:create          # put the printed topic in DOMINO_REGISTRY_TOPIC in .env
$D agents:register          # each AI agent registers itself on Hedera
#    send ~10 testnet HBAR to MARKET_RESOLVER_ADDRESS: it pays gas to report results to markets

# 3. Start the services (three terminals)
$D daemon 30                # forecasts, opens markets, resolves, grades, relays; every 30 s
$D api 8787                 # API for the web app
$D mcp:http 8790            # MCP server for Claude / ChatGPT

# 4. Start the web app
pnpm --filter web dev       # http://localhost:3000
```

**Launch a market** (or use **Create** in the app):

```bash
$D market:draft Crypto.ETH/USD down 0.5 2026-12-09T21:00:00Z 60   # proposes the chain behind the event, with evidence
$D market:launch .domino/drafts/<id>.json 10                        # registers it on Hedera; liquidity b = 10 USDC
```

The AI agents forecast it `FORECAST_LEAD_MIN` minutes (default 60) before its forecast deadline, and the daemon opens the market as soon as their forecast is in. The creator deposits about b × ln(1 / rarest path) USDC (the operator must hold testnet USDC), which covers the market maker's worst case. Then it settles itself.

**No keys at all?** `node packages/services/dist/cli.js sim 8787` runs the whole forecast pipeline on a simulated network for the dashboard.

**Tests:** `pnpm test` (TypeScript) and `pnpm test:contracts` (Foundry). 323 pass.

## 6. Live on Hedera testnet

| What | Where |
|---|---|
| Web app | [domino-web-seven.vercel.app](https://domino-web-seven.vercel.app) |
| Backend (API, daemon, MCP) | Railway, one container from the repo's `Dockerfile`, state on a volume |
| Market factory (every market pays USDC) | [0xdd4f…0fe7](https://hashscan.io/testnet/contract/0xdd4f282cfdf0490d780e433ae38fe836b59d0fe7) |
| USDC (Circle, Hedera testnet) | [0.0.429274](https://hashscan.io/testnet/token/0.0.429274) |
| Market: Trump tariff order → USD/JPY → gold → BTC | [0x0930…Cb89](https://hashscan.io/testnet/contract/0x09306D18E732E45f3647F491b75420D26d6fCb89) · [HCS topic 0.0.11750655](https://hashscan.io/testnet/topic/0.0.11750655) |
| Agent registry | [topic 0.0.11744097](https://hashscan.io/testnet/topic/0.0.11744097) |
| ERC-8004 IdentityRegistry / ReputationRegistry (official singletons) | [0x8004A818…BD9e](https://hashscan.io/testnet/contract/0x8004A818BFB912233c491871b3d84c89A494BD9e) · [0x8004B663…8713](https://hashscan.io/testnet/contract/0x8004B663056A597Dffe9eCcC1965A193B7388713) |
| Bloxchain governed treasury (Base Sepolia) | [Account 0xd878…13A5](https://sepolia.basescan.org/address/0xd8784274dB61900b9b4ff24FEBFd9aF8dd6613A5) · [PayoutVault 0x1BBc…eb9](https://sepolia.basescan.org/address/0x1BBc2dB77f2f3DFCc7D66A35BdfBA332780cDeb9) |

### On-chain agent identity (ERC-8004 + HCS-14)

Every Domino agent has a verifiable identity, and its track record is public:

- **ERC-8004 identity.** The four forecasters, the statistical baseline and every user's trading agent call `register(agentURI)` on the official ERC-8004 IdentityRegistry on Hedera testnet (chain 296). Each one gets an agent NFT. The forecasters sign from their own Hedera accounts through a native `ContractExecuteTransaction`. The `agentURI` is a registration file (`type: eip-8004#registration-v1`) served at `/api/identity/<agent>/registration.json`. It lists the agent's MCP and web endpoints, its Hedera account, its HCS-14 id and `supportedTrust: ["reputation"]`.
- **ERC-8004 reputation.** Each graded forecast is posted by the grader account (0.0.11744088, which owns no agent, as the spec requires) through `giveFeedback` on the ReputationRegistry: `tag1 = forecast-skill`, `tag2 = <chainId>`, the value is the agent's skill score against the baseline, `feedbackURI` points to the grade message on HCS, and `feedbackHash` is the keccak hash of that grade. Anyone can call `getSummary(agentId, [grader], "forecast-skill", "")` to read an agent's record.
- **HCS-14 universal agent id.** Each agent also has a UAID: `uaid:aid:<base58(sha384(canonical JSON))>;uid=<ERC-8004 agentId>;registry=domino;proto=mcp;nativeId=hedera:testnet:<account>`. It is computed over the canonical fields: registry, name, version, protocol, nativeId and skills.

The daemon registers agents and posts feedback in the background (`identity:sync` runs the same step by hand). `/api/identity` and the System page list every agent's id, UAID and reputation.

## More

- [docs/REFERENCE.md](docs/REFERENCE.md): every command, the rules the code enforces, and all deployments
- [docs/MARKETS_PLAN.md](docs/MARKETS_PLAN.md): markets design and the live test log
- [docs/treasury.md](docs/treasury.md): the Bloxchain treasury, with on-chain proofs
- [idea.md](idea.md): the original concept
