# Domino

Forecasting agents that grade **every link in a chain of linked events**, a trading agent that acts on Hedera, and a governed treasury that pays agents for proven skill. See [idea.md](idea.md) for the full concept.

## Layout

| Path | What it is |
|---|---|
| `packages/core` | Chain specs (zod), forecasts, per-link log scoring, probability propagation, commit-reveal hashing, resolution rules, Pyth feed ids, hourly chain template |
| `packages/oracle` | Pyth Hermes client (prints + signed-update hashes as evidence), Kalshi implied-probability client, price-node resolver |
| `packages/hedera` | HCS message types, topic create/submit, mirror-node reader with chunk reassembly, ledger that rebuilds a chain's state from its topic |
| `contracts` | `PayoutVault.sol`: registered payees, per-payout and per-epoch caps, one payout per HCS grade. Owned by a Bloxchain governed Account |
| `specs/chains` | Example chains: FOMC (Dec 9, 2026) and CPI (Dec 10, 2026) |

## Setup

```bash
pnpm install
pnpm -r build
pnpm test             # TypeScript tests
pnpm test:contracts   # Foundry tests
cp .env.example .env  # then fill in Hedera, Pyth and Base Sepolia settings
```

## Rules the code enforces

- A chain spec is registered on HCS first; data sources, thresholds and windows cannot change afterwards. A child's window starts after its parent's ends.
- Forecasts are committed as salted hashes before the deadline, paid by the agent's registered Hedera account; late, duplicate or impersonated commits are ignored.
- Each agent gives `P(root)` and, per link, `P(child | parent)` and `P(child | not parent)`. The realised path's log score splits into one term per link; skill is measured against a baseline, so copying it earns zero. Unrevealed commits score worst-case.
- Price nodes resolve from Pyth prints at the pre-registered window boundaries; stale or low-confidence prints make the node invalid instead of guessing. Judgment nodes need multiple agreeing resolvers and settle only through review.
- Only the resolver account's first resolution per node counts.
- The vault pays only registered payees, within caps, once per HCS grade, and only when called by its owner (the Bloxchain Account).

## Not built yet

- Forecasting agents (specialists, critic), trading agent (Hedera Agent Kit + SaucerSwap), buyer agent (x402)
- Grader service (ledger → scores → grade messages) and relayer (HCS grades → Bloxchain Account → vault)
- Bloxchain Account setup with `@bloxchain/sdk` (roles, allowlist of `PayoutVault.payout`, delayed path only)
- HCS-14 identities, dashboard
