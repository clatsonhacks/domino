# Domino: design research notes

Notes behind `docs/design-spec.md`. Collected 2026-12-05. "Measured" means the value was read from the live page's computed styles in a browser. Everything else is from published write-ups.

## 1. Winning hackathon projects: what judges rewarded

| Event | Winner / finalist | What it shows | Source |
|---|---|---|---|
| Hedera Hello Future **Apex** (May 2026), AI & Agents | **Dossier**, 2nd place ($13.5k): three agents scan sources, cross-check claims, score confidence, and **attest every step on HCS** | Judges reward a multi-agent process you can audit, with each step tied to a consensus record. Domino should treat HCS sequence numbers and hashes as main UI elements, not as footnotes. | https://hedera.com/blog/these-are-the-winners-of-the-hello-future-apex-hackathon/ |
| Hello Future Apex, AI & Agents | **Space Lord**, 1st: CLI with exchange, wallet and portfolio driven by an agent in natural language | A terminal feel is acceptable, even rewarded, for agent tooling | same |
| Hello Future Apex, DeFi | **Herald** (leverage on Bonzo + SaucerSwap), **Lamina** (an agent that runs the bond lifecycle) | DeFi agents win when every action is explained and linked to a transaction | same |
| ETHGlobal **Buenos Aires** 2025 (top 10 of 475) | **Hubble Trading Arena**: trading agents hire research agents, pay them over x402, and track reputation with ERC-8004 | "Arena" and "leaderboard" framing. Agent economics are shown as flows between named agents. | https://ethglobal.com/showcase/hubble-trading-arena-oddx1 , https://www.bitrue.com/blog/top-10-winning-projects-of-ethglobal-buenos-aires-hackathon |
| ETHGlobal **Cannes** 2026 finalists | **DIVE**: "AI swarm engine verifying real-world truth for prediction markets". **ENShell**: a policy shell between agent and signer. **Corpus**: agent corporations | Two themes: agents and prediction-market truth, and agent guardrails/governance. Both are Domino's tracks. | https://crypto.news/ai-agents-privacy-and-prediction-markets-define-ethglobal-cannes-2026-finalists/ |
| ETHGlobal **Bangkok** 2024 finalists | **Industry.ai** (four specialised agents), **DAOGenie** (agents act on DAO votes), Dark Factory, MiniDAO | Earlier winners already used specialist agents with a governance layer. The "specialists + critic + trader + governed treasury" story fits what judges recognise. | https://www.theblock.co/post/326975/ethglobal-hackathons-10-finalists-showcase-ai-agents-crypto-games-dao-tools-and-more |
| Hedera Africa Hackathon 2025 | Greenafrica (1st), Carboni (2nd), Effisend X Africa (3rd, AI payment routing) | Real-world proof and payment flows | https://news.bitcoin.com/nigerias-greenafrica-claims-100k-top-prize-as-hedera-hackathon-draws-45000-participants/ |
| Other agent and prediction showcase entries | AIMM (agent market-making on prediction markets; Pyth and Chainlink prizes), Prophet.ai, Inferra, Molfi | Many agent forecasting entries. To stand out, Domino needs a distinctive visual centrepiece, not a generic list of markets. | https://ethglobal.com/showcase/aimm-ajcan , https://ethglobal.com/showcase/prophet-ai-g0jzy |

Limitation: ethglobal.com showcase pages are behind a Cloudflare bot check (HTTP 403 for fetch and for the browser). I could not screenshot the winners' own UIs. The conclusions above about winning UIs come from the descriptions, demo framing and judging tracks. The visual system comes from the production products below, which I inspected directly.

## 2. Production references (inspected live)

### Alpha Arena by Nof1: https://alphaarena.ai , https://nof1.ai
- Alpha Arena: the whole UI is **IBM Plex Mono** (measured). It uses a white page, black hairline rules and a **ticker strip** of prices at the top with odometer-style digits. Its best-known element is **"MODELCHAT"**: a feed of each AI model's reasoning in cards, each with the model's colour, a timestamp and "click to expand".
- Nof1.ai: an editorial serif (**Signifier**, weight 450, letter-spacing about -0.011em, measured) on warm off-white `#F9F9F8` with ink `#21201C`. The hero is a **ridgeline (joyplot) chart** of market paths in muted multicolour.
- Lesson: one strong typographic voice, visible agent reasoning, and an identity colour per agent. A live ticker makes the page feel like a market.

### Pyth Terminal: https://app.pyth.com (formerly insights.pyth.network)
- Background `oklch(0.145 0 0)` (neutral near-black, measured). Body text **Suisse Int'l** with headings in **Suisse Works serif** (measured on h2). Sidebar navigation, dense feed table with 12px uppercase-ish headers in `oklch(0.708 0 0)`, and a gradient promo card set in serif.
- Lesson: **a serif display face inside a dark data terminal** is the established look for market data and intelligence, and it is the source of the "terminal meets editorial" direction.

### Hyperliquid: https://app.hyperliquid.xyz/trade
- Background `#0D171C` (teal-tinted black, measured). One brand accent, teal `#50D2C1`. Muted buy green `#20A97F` and sell pink-red `#ED7088`, with dark tints `#1E5C49` / `#702937` for book depth.
- The document title updates live (`59.745 | HYPE | Hyperliquid`). Hairline 1px dividers, 3 panes, no shadows, numbers update in place.
- Lesson: restrained colour, real density, and prices that change in place. Tinted blacks look better than pure `#000`.

### Linear: https://linear.app
- Background `#08090A`, text `#F7F8F8` (measured). **Inter Variable at weight 510**, h1 56px with letter-spacing **-1.232px (-0.022em)**.
- The hero headline is revealed with a staggered blur-and-fade, and the product UI sits on a faint grid.
- Lesson: motion is used as finish, not as spectacle. Use medium weights such as 510 rather than 600–700 bold, and negative tracking on display sizes.

### Metaculus: https://www.metaculus.com/questions/
- Background `#22262B`, Inter (measured). A forecast is shown as one **big probability on a gauge arc** ("89% chance") with a delta under it ("↑ 8% today"). Multi-outcome questions show **filled proportional bars** per outcome with the resolved result ("Result: No").
- Lesson: one dominant number, its delta next to it, and the resolved state shown inline.

### Vercel Geist: https://vercel.com/geist/colors
- 10 colour scales of 10 steps each, plus gray-alpha and P3 colours where supported. Background steps are separate from component steps.
- Lesson: build tokens as scales with semantic aliases, not one-off hex values.

### Not reachable from this environment
- polymarket.com and kalshi.com refused navigation from the in-app browser. I worked from general knowledge only. Polymarket uses large market cards with a % chance and a sparkline, and Kalshi uses a clean light editorial look. Neither is a primary reference.

## 3. Bloxchain vocabulary (for the treasury UI)
- Roles in the protocol: **Owner** (admin, approve), **Broadcaster** (executes meta-transactions and pays gas), **Recovery** (emergency). It also has runtime RBAC with function-level permissions and per-operation timelocks. Domino adds a **settler** (request) and an **approver** (approve) as runtime roles.
- Sources: https://github.com/PracticalParticle/Bloxchain-Protocol (README and TECHNICAL_OVERVIEW), https://particle-cs-website.pages.dev/blog/multi-phase-security

## 4. Measured contrast (WCAG) on Domino's proposed palette
Text on `#0B0C0E` / `#101216` / `#15181D`:
- fg-100 `#EDE9DF`: 16.1 / 15.5 / 14.7
- fg-300 `#B4B8BF`: 9.8 / 9.4 / 8.9
- fg-400 `#8B9099`: 6.1 / 5.8 / 5.6 (AA for body text)
- fg-500 `#5D636C`: 3.2 / 3.1 / 2.9 (**only** for disabled text, axis ticks and decoration; never essential text)
- amber `#FFB224`: 10.9, yes `#36D6B0`: 10.6, no `#FF6B57`: 7.0, review `#6EA8FE`: 8.1, base `#5B8CFF`: 6.2
- Ink pips on bone tile `#E8E1CF`: 15.0. Ink text on amber, yes and no fills: 10.9 / 10.6 / 7.0
