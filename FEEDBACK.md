# Bloxchain builder feedback

From building Domino's governed treasury: a `BasicAccount` minted from the official `BasicFactory`
on Base Sepolia owns a `PayoutVault`, and agent payouts run only through the time-delayed path.
Versions: `@bloxchain/sdk@2.0.2`, `@bloxchain/contracts@2.0.0` (npm `latest`, December 2026).
Integration code: [`packages/treasury`](packages/treasury), design: [`docs/treasury.md`](docs/treasury.md).

## What worked well

- **Official address catalog in the npm package.** `official-deployed-addresses.json` plus
  `resolveOfficialNetwork` / `getOfficialBasicMint` / `getOfficialAddress` meant no hand-copied
  addresses. A read-only check on Base Sepolia confirmed `BasicFactory.implementation()` returns the
  catalog's `BasicAccount`. The `declarationPolicy` block, which says how a network becomes official,
  builds trust.
- **Deterministic mint.** `predictClone` + `isClone` + `cloneBloxDeterministic` make bootstrap
  idempotent for free. The client refuses `from != initialOwner` before any RPC call, which is the right UX.
- **The schema bitmap is a real policy tool.** Registering `payout` with only
  `EXECUTE_TIME_DELAY_{REQUEST,APPROVE,CANCEL}` makes the timelock-free meta paths impossible for that
  function at the Account level, not just "we promise not to call them". That fit the
  "agents never move money instantly" requirement exactly.
- **Honest docs about sharp edges.** The `waitForTransactionAndAssertInner` docs ("a mined
  transaction is not a successful one") and the `metaTxDeadlineFor` explanation (duration vs absolute
  deadline) saved us real bugs. `simulationMode: 'skip' | 'warn-only' | 'strict'` exists and is documented
  in the `TransactionOptions` type.
- **Readable, well-commented Solidity.** When the docs ran out, `EngineBlox.sol` and
  `GuardControllerDefinitions.sol` answered every question (permission model, handler/execution
  dual check, which roles get which defaults). The inline `@custom:security` notes are excellent.
- **`readAs` / `setReadSender`.** It removes the confusing `NoPermission(0x0)` on role-gated views
  from read-only wrappers.

## Bugs

1. **`ROLES` constant is wrong in `@bloxchain/sdk@2.0.2`.** `ROLES.OWNER_ROLE` (and the others) is
   `0x3078623139...`, the hex encoding of the *string* `"0xb19546df..."` (66 bytes), not the bytes32
   hash. `CORE_ROLE_HASHES.OWNER_ROLE` is correct (`0xb19546df...214e` = `keccak256("OWNER_ROLE")`).
   Root cause, in `dist/types/lib.index.js`: a local helper
   `const keccak256 = (str) => toHex(k256(new TextEncoder().encode(str)))` wraps viem's `keccak256`,
   which already returns hex, in a second `toHex`, so the hash *string* is hex-encoded again. Anyone who calls
   `getAuthorizedWallets(ROLES.OWNER_ROLE)` gets a revert or empty result. We compute
   `keccak256(toHex(name))` ourselves and test that it equals `CORE_ROLE_HASHES`.
2. **GuardController guide examples do not run as written** (`docs/guard-controller.md`):
   - they import from `'@bloxchain/sdk/typescript'`, which is not an export path of the package;
   - they `await guardConfigBatchExecutionParams(...)`, but the function is synchronous (harmless, misleading);
   - they call `encodeAbiParameters(['string','string','uint8[]'], …)`, but viem wants parameter objects;
   - they sign with `walletClient.signMessage({ message: { raw: metaTx.message } })`. That adds the
     EIP-191 prefix, while the contract verifies an EIP-712 digest. The SDK's own
     `MetaTransactionSigner.signMetaTransactionWithWallet` / `signMetaTransaction` do it correctly
     ("no personal_sign prefix"). The guide should use them.

## Confusing / doc gaps

- **The SDK README links to `../../docs/...`.** Those relative links are dead on npmjs.com and in
  `node_modules`. We had to find the GitHub docs by hand. Absolute GitHub URLs would fix it.
- **No end-to-end "governed function" recipe.** The most common integrator task needs four
  separate concepts: register function → whitelist target → create role + grant on *both* the
  execution selector and the handler selector (`executeWithTimeLock` / `approveTimeLockExecution` /
  `cancelTimeLockExecution`) → add wallet. The guard guide has no example of granting a role permission for a
  registered function; it points to `RuntimeRBACDefinitions.sol`. We learned the dual-selector requirement from
  `_validateExecutionAndHandlerPermissions`. One worked example (custom requester role + approver role
  for a registered function) would save hours. `flowReadiness` looks like it helps, but no doc shows
  how to use it for this case.
- **The meta-tx `requester` for config batches is never stated.** The guide passes `ownerAddress` as
  the first argument of `generateUnsignedMetaTransactionForNew` without saying it is
  `TxParams.requester`, or that the signer must hold the SIGN action on both selectors.
- **The `BasicAccount` timelock floor (1 day) is easy to miss.** It is in a factory type comment and
  an archived catalog note, not in the README "Minting" section. For hackathon demos, this decides
  everything: there is no way to show a full request→approve cycle in one sitting on the official
  mint. Please state it prominently. A documented, official, testnet-only short-timelock path would
  also help (CopyBlox/TestAccount are explicitly unofficial).
- **The guard config encoders take `(client, definitionAddress, …)` but ignore both.** The docs say
  they "call the deployed definitions contract", but the signatures and names (`_client`) show they
  encode locally. Either drop the parameters or document that they are unused.
- **Version skew.** `@bloxchain/sdk` is `2.0.2` and `@bloxchain/contracts` is `2.0.0`. The SDK
  README recommends TypeScript 6.x, while TS 5.9 compiled our NodeNext project fine. It also says
  "viem currently 2.50.x", while the devDependency is 2.58.7. Small, but it makes "use the latest"
  less obvious.

## Gas and testnet notes

- **The mint is heavy.** About 16.27M gas is observed per clone (catalog note). The SDK sends at the
  EIP-7825 cap (`2^24`) on Base Sepolia (no network overlay). Base Sepolia's block gas limit is 120M,
  so it fits, but the owner wallet needs more ETH than integrators expect. The catalog's per-network
  `gas` overlay is a nice touch.
- **`eth_estimateGas` can undershoot guarded approvals.** EngineBlox swallows the inner call's
  revert into a FAILED record. A binary-search estimate can therefore choose a gas limit where the
  *inner* call runs out of gas while the outer call succeeds. We always send
  `approveTimeLockExecution` with an explicit gas limit. Worth a warning next to
  `waitForTransactionAndAssertInner`. An on-chain `gasleft() >= gasLimit` check before the inner call
  would remove the footgun.
- **Landing a revert on-chain for a demo.** To show a rejected action on an explorer (for example an
  early approval reverting `BeforeReleaseTime`), you need `simulationMode: 'skip'` and an explicit
  `gas`. Otherwise viem's estimate fails client-side and nothing is broadcast. Documenting this pairing
  would help.

## Suggestions

1. Fix `ROLES` (or remove it in favor of `CORE_ROLE_HASHES`) and add a unit test comparing it to `keccak256`.
2. Add an SDK helper such as `grantGuardedFunction({ signature, actions, roles })` that returns both
   the guard-config and role-config batches, including the handler-selector grants.
3. Have `executeWithTimeLock` resolve the new `txId` from the receipt (`txIdFromReceipt` exists, but
   the wrapper returns only `{ hash, wait }`).
4. Add a typed `getTransactionHistory` filter by target/selector, or an event-indexed helper, so
   dashboards do not page through every record.
5. Make README links absolute and add a "governed payout" example next to the minting section.
