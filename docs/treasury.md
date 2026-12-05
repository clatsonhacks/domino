# Governed treasury (Bloxchain on Base Sepolia)

Domino pays forecasting agents for graded skill. The money sits on **Base Sepolia** behind a
**Bloxchain governed Account** minted from the **official** `BasicFactory`, and every payout goes
through the Account's **time-delayed path**: request → timelock → approval. Agents hold no keys in
the Account; they are only payee addresses in `PayoutVault`.

Code: [`packages/treasury`](../packages/treasury) · Contract: [`contracts/src/PayoutVault.sol`](../contracts/src/PayoutVault.sol)

## Versions and official addresses

| Item | Value |
|---|---|
| `@bloxchain/sdk` | `2.0.2` (npm `latest`, pinned exactly) |
| `@bloxchain/contracts` | `2.0.0` (npm `latest`, pinned exactly) |
| Catalog | `createx-v1.1.0` from `@bloxchain/contracts/official-deployed-addresses.json`, network `base-sepolia` (chainId 84532), status `official` |
| `BasicFactory` (official mint) | [`0xd0b7fb73518a6f02a06213c909ecb9f410c48da8`](https://sepolia.basescan.org/address/0xd0b7fb73518a6f02a06213c909ecb9f410c48da8) |
| `BasicAccount` (clone template) | [`0xcd82b509a099b69e612ebc8c20bbe9f900b17402`](https://sepolia.basescan.org/address/0xcd82b509a099b69e612ebc8c20bbe9f900b17402) |
| `GuardControllerDefinitions` | `0xc3978841885f8c6f7b408b7264c63842d66d0b2c` |
| `RuntimeRBACDefinitions` | `0xebf95ea80e5a5576f49b1458babbe5694e01c895` |
| `EngineBlox` (library) | `0x3500b5a7b73d691b32cec7bb7346dc16e78808a3` |
| USDC (Circle, 6 decimals) | [`0x036CbD53842c5426634e7929541eC2318f3dCF7e`](https://sepolia.basescan.org/address/0x036CbD53842c5426634e7929541eC2318f3dCF7e) |

Addresses are never typed by hand in code: bootstrap resolves them with the SDK's
`resolveOfficialNetwork(official, 84532)` / `getOfficialBasicMint()` and checks on-chain that
`BasicFactory.implementation()` equals the catalog's `BasicAccount`.

## Architecture

```mermaid
flowchart LR
  subgraph Hedera
    G[Grader account] -- GradeMessage --> T[(Chain HCS topic)]
    R[(Registry topic)] -- AgentMessage: payee --> RL
    T -- grade + seq --> RL[Relayer<br/>packages/treasury]
    RL -- PayoutMessage --> T
  end
  subgraph Base Sepolia
    RL -- "executeWithTimeLock(vault, payout, ...)<br/>settler key" --> A[Bloxchain Account<br/>BasicAccount clone]
    AP[Approver key] -- "approveTimeLockExecution(txId)<br/>after releaseTime" --> A
    A -- "payout(payee, amount, topic, seq)<br/>only allowlisted call" --> V[PayoutVault<br/>owner = Account]
    V -- USDC.transfer --> P[Agent payee]
    O["Owner (cold)"] -. "signs governance meta-tx<br/>(roles, allowlist, payees, caps)" .-> A
  end
```

```
 HCS grade (topic, seq) ──► relayer ──preflight──► rejected (no gas)  ──► PayoutMessage{rejected}
                                  │
                                  └─► Account.executeWithTimeLock ──► record PENDING (releaseTime = now + timelock)
                                                                         │                 │
                                                       approver cancels ─┘                 └─ approver approves after releaseTime
                                                       CANCELLED                              Account calls vault.payout(...)
                                                                                              ├─ ok      → COMPLETED (USDC sent)
                                                                                              └─ revert  → FAILED (NotPayee / OverPayoutCap /
                                                                                                           AlreadyPaid / OverEpochCap / ...)
```

Why the vault exists: Bloxchain gates ERC-20 transfers by **token contract**, not by recipient.
`PayoutVault` adds the recipient rules: registered payees only, per-payout and per-epoch caps,
and exactly one payout per HCS grade (`gradeId = keccak256(abi.encode(topicId, seq))`). The vault
is `onlyOwner` and its owner is the Account, so the Account's governance governs the money.

## Roles

| Wallet | Account role(s) | Can | Cannot |
|---|---|---|---|
| Owner (cold) | `OWNER` | mint the Account; sign role/guard config batches; sign or timelock `setPayee` / `setCaps` | request or approve payouts (no `payout` grant) |
| Recovery (cold) | `RECOVERY` | SecureOwnable recovery flows | anything else |
| Settler (hot) | `BROADCASTER` + `DOMINO_PAYOUT_REQUESTER` | `executeWithTimeLock` for `payout`; cancel; submit owner-signed meta-txs | approve; change payees/caps alone (needs the owner's signature) |
| Approver (hot) | `DOMINO_PAYOUT_APPROVER` | `approveTimeLockExecution` for `payout` after `releaseTime`; cancel | request |
| Agents | none | receive USDC as registered payees | anything in the Account |

Grants are set in one atomic role-config batch (`governance.ts` → `roleGrants()`). A wallet needs
the action on **both** the vault selector and the GuardController handler selector.

The guard config registers exactly three vault functions and whitelists the vault as their only target:

| Function | Supported actions | Path |
|---|---|---|
| `payout(address,uint256,string,uint64)` | time-delay request / approve / cancel **only** | delayed only: the schema has no meta action, so `requestAndApproveExecution` and meta-approve are impossible for payouts at the Account level |
| `setPayee(address,bool)` | time-delay + owner-signed meta request-and-approve | governance |
| `setCaps(uint256,uint256)` | time-delay + owner-signed meta request-and-approve | governance |

`sweep` is deliberately not registered, so the Account cannot call it until governance registers it.

## Flows

| Action | Result | Where it is enforced |
|---|---|---|
| Payout to a registered agent within caps | ✅ request → PENDING; after the timelock, approval executes it (COMPLETED, `Paid` event) | Account + vault |
| Any payout before its release time | ⏳ held; `approveTimeLockExecution` reverts `BeforeReleaseTime` | EngineBlox `txDelayedApproval` |
| Held payout that should not happen | ⏳→✖ approver (or settler) cancels immediately → CANCELLED | Account |
| Unregistered payee / over cap / already paid | ✖ preflight rejects without gas; if forced, the Account accepts the request and the vault reverts it at approval → FAILED with the custom error | vault |
| Request by a wallet without the requester role (e.g. the approver, or an agent) | ✖ reverts `NoPermission` | EngineBlox permission check |
| Any call other than the three vault functions (e.g. `USDC.transfer` directly) | ✖ reverts: no role holds the selector (`NoPermission`), and the target is not whitelisted for it | EngineBlox / GuardController |
| Instant one-signature payout (meta request-and-approve) | ✖ impossible: `payout` schema has no meta actions | Account schema |

Notes:

- `BasicAccount` enforces a timelock between **1 day and 90 days**. There is no shorter demo timelock;
  record a request, come back after a day, approve.
- A mined approval can still contain a **FAILED** inner record (the vault reverted). The treasury reads
  the inner outcome from the receipt (`readInnerOutcomes`) and decodes the vault error. `status` shows it
  as `rejected` with `reason` = the custom error name.
- Approvals are sent with an explicit gas limit (`APPROVE_GAS`): because the inner failure is swallowed,
  an `eth_estimateGas` answer can be too low for the inner call and still "succeed".

## Setup

Prerequisites: Node 22+, pnpm, Foundry. Four fresh **testnet-only** wallets (owner, recovery, settler,
approver); fund owner, settler and approver with Base Sepolia ETH; get Base Sepolia USDC from
<https://faucet.circle.com>.

```bash
pnpm install
cd contracts && forge build && forge test && cd ..      # builds the PayoutVault artifact bootstrap deploys
pnpm --filter @domino/treasury build
cp packages/treasury/.env.example .env                  # or merge into the repo-root .env
# fill OWNER_PRIVATE_KEY, RECOVERY_ADDRESS, SETTLER_PRIVATE_KEY, APPROVER_PRIVATE_KEY, PAYEES

pnpm --filter @domino/treasury start bootstrap          # idempotent; prints addresses + explorer links
# copy BLOX_ACCOUNT_ADDRESS and PAYOUT_VAULT_ADDRESS into .env
pnpm --filter @domino/treasury start fund 20000000      # 20 USDC from the settler wallet to the vault
pnpm --filter @domino/treasury start status
```

Bootstrap steps (each skipped when already done):

1. `BasicFactory.cloneBloxDeterministic` (owner sends; broadcaster = settler; recovery; timelock) — the
   address is predicted first, so a re-run finds the existing Account.
2. Deploy `PayoutVault(USDC, owner = Account, caps, epoch)` with viem from `contracts/out` (or use
   `contracts/script/DeployPayoutVault.s.sol`).
3. Guard config batch (owner-signed meta-tx, broadcast by the settler): register `payout`, `setPayee`,
   `setCaps`; whitelist the vault for each.
4. Role config batch (same signing pattern): create `DOMINO_PAYOUT_REQUESTER` (settler) and
   `DOMINO_PAYOUT_APPROVER` (approver) with their grants; governance grants for owner/broadcaster.
5. Register `PAYEES` in the vault (owner-signed `setPayee` through `requestAndApproveExecution`).

Every Bloxchain write is checked with `waitForTransactionAndAssertInner`, so a FAILED inner record
stops bootstrap instead of passing silently.

## Operating

```bash
pnpm --filter @domino/treasury start request <payee> <units> <hcsTopic> <seq> [--force]
pnpm --filter @domino/treasury start approve-ready [--cancel-doomed]
pnpm --filter @domino/treasury start cancel <txId> [--as settler]
pnpm --filter @domino/treasury start sync                 # PayoutMessages for changed requests
pnpm --filter @domino/treasury start register-payee <addr...>
pnpm --filter @domino/treasury start set-caps <perPayout> <epoch>
```

Programmatic use (the services daemon):

```ts
import { openTreasury } from "@domino/treasury";
const { client } = await openTreasury();
const messages = await client.relay([{ topicId, seq, grade, payee }]); // PayoutRelay; post to HCS
const status = await client.status();                                 // GET /api/treasury shape
```

The relayer is idempotent: it skips grades the vault already paid (`vault.paid(gradeId)`) and grades
with a live request in the Account's own records, so a lost state file cannot cause a second request.

## Demo script (allowed + rejected on-chain)

Day 0:

```bash
pnpm --filter @domino/treasury start demo-allowed                 # registered payee, within caps → PENDING #N
pnpm --filter @domino/treasury start demo-rejected unregistered   # forced → PENDING #M (vault will reject)
pnpm --filter @domino/treasury start demo-rejected early-approve N  # approve before release → reverts BeforeReleaseTime
pnpm --filter @domino/treasury start demo-rejected no-role        # approver tries to request → reverts NoPermission
pnpm --filter @domino/treasury start status
```

Day 1 (after the timelock):

```bash
pnpm --filter @domino/treasury start approve-ready
#  #N ... ALLOWED - paid
#  #M ... REJECTED on-chain by the vault: NotPayee(0x...)
```

## Deployment record (fill in after bootstrap)

| What | Link |
|---|---|
| Governed Account | `https://sepolia.basescan.org/address/<BLOX_ACCOUNT_ADDRESS>` |
| Mint tx (`cloneBloxDeterministic`) | `https://sepolia.basescan.org/tx/<hash>` |
| PayoutVault | `https://sepolia.basescan.org/address/<PAYOUT_VAULT_ADDRESS>` |
| Guard config batch | `https://sepolia.basescan.org/tx/<hash>` |
| Role config batch | `https://sepolia.basescan.org/tx/<hash>` |
| Payee registration | `https://sepolia.basescan.org/tx/<hash>` |
| Allowed: request | `https://sepolia.basescan.org/tx/<hash>` |
| Allowed: approval (COMPLETED, `Paid`) | `https://sepolia.basescan.org/tx/<hash>` |
| Rejected: early approval (`BeforeReleaseTime`) | `https://sepolia.basescan.org/tx/<hash>` |
| Rejected: no role (`NoPermission`) | `https://sepolia.basescan.org/tx/<hash>` |
| Rejected: vault revert at approval (FAILED, `NotPayee`) | `https://sepolia.basescan.org/tx/<hash>` |
