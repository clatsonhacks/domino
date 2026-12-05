import {
  GuardConfigActionType,
  RoleConfigActionType,
  TxAction,
  createBitmapFromActions,
  encodeAddFunctionToRole,
  encodeAddTargetToWhitelist,
  encodeAddWallet,
  encodeCreateRole,
  encodeRegisterFunction,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  type GuardConfigAction,
  type RoleConfigAction,
} from "@bloxchain/sdk";
import { keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import {
  GOVERNANCE_OPERATION_NAME,
  PAYOUT_OPERATION_NAME,
  PAYOUT_SELECTOR,
  PAYOUT_SIGNATURE,
  SET_CAPS_SELECTOR,
  SET_CAPS_SIGNATURE,
  SET_PAYEE_SELECTOR,
  SET_PAYEE_SIGNATURE,
} from "./vault.js";

/**
 * Role hashes are keccak256 of the role name (EngineBlox.createRole / OWNER_ROLE constants).
 * NOTE: computed here on purpose. `ROLES` exported by @bloxchain/sdk@2.0.2 holds hex of the
 * hash *string* (66 bytes), not the bytes32 hash; `CORE_ROLE_HASHES` is correct. See FEEDBACK.md.
 */
export const roleHash = (name: string): Hex => keccak256(toHex(name));

export const OWNER_ROLE = roleHash("OWNER_ROLE");
export const BROADCASTER_ROLE = roleHash("BROADCASTER_ROLE");
export const RECOVERY_ROLE = roleHash("RECOVERY_ROLE");

export const PAYOUT_REQUESTER_ROLE_NAME = "DOMINO_PAYOUT_REQUESTER";
export const PAYOUT_APPROVER_ROLE_NAME = "DOMINO_PAYOUT_APPROVER";
export const PAYOUT_REQUESTER_ROLE = roleHash(PAYOUT_REQUESTER_ROLE_NAME);
export const PAYOUT_APPROVER_ROLE = roleHash(PAYOUT_APPROVER_ROLE_NAME);

/**
 * `payout` is registered with the time-delay actions ONLY. No meta-transaction action is in its
 * schema bitmap, so no role can ever be granted `requestAndApproveExecution` (instant, timelock-free)
 * or meta-approve for a payout: the delayed path is enforced by the Account itself, not by our code.
 */
export const PAYOUT_SUPPORTED_ACTIONS = [
  TxAction.EXECUTE_TIME_DELAY_REQUEST,
  TxAction.EXECUTE_TIME_DELAY_APPROVE,
  TxAction.EXECUTE_TIME_DELAY_CANCEL,
] as const;

/**
 * Registry/caps changes: the owner may use the timelocked path, or sign a one-shot meta-tx that the
 * broadcaster submits (governance by the cold owner key). Hot keys alone can never change them.
 */
export const GOVERNANCE_SUPPORTED_ACTIONS = [
  TxAction.EXECUTE_TIME_DELAY_REQUEST,
  TxAction.EXECUTE_TIME_DELAY_APPROVE,
  TxAction.EXECUTE_TIME_DELAY_CANCEL,
  TxAction.SIGN_META_REQUEST_AND_APPROVE,
  TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
] as const;

export interface GovernedFunction {
  signature: string;
  selector: Hex;
  operationName: string;
  actions: readonly TxAction[];
}

export const GOVERNED_FUNCTIONS: readonly GovernedFunction[] = [
  { signature: PAYOUT_SIGNATURE, selector: PAYOUT_SELECTOR, operationName: PAYOUT_OPERATION_NAME, actions: PAYOUT_SUPPORTED_ACTIONS },
  { signature: SET_PAYEE_SIGNATURE, selector: SET_PAYEE_SELECTOR, operationName: GOVERNANCE_OPERATION_NAME, actions: GOVERNANCE_SUPPORTED_ACTIONS },
  { signature: SET_CAPS_SIGNATURE, selector: SET_CAPS_SELECTOR, operationName: GOVERNANCE_OPERATION_NAME, actions: GOVERNANCE_SUPPORTED_ACTIONS },
];

export const bitmap = (actions: readonly TxAction[]): number => createBitmapFromActions([...actions]) as number;

/**
 * Guard config batch: register each vault function the Account may call, and whitelist the vault
 * as the only target for each. `registered` holds selectors already present (idempotent re-runs).
 * The SDK encoders take (client, definitionAddress) but encode locally; the arguments are unused.
 */
export function guardConfigPlan(
  client: PublicClient,
  definitions: Address,
  vault: Address,
  existing: { registered: ReadonlySet<string>; whitelisted: ReadonlyMap<string, readonly string[]> },
): GuardConfigAction[] {
  const actions: GuardConfigAction[] = [];
  for (const fn of GOVERNED_FUNCTIONS) {
    if (!existing.registered.has(fn.selector.toLowerCase())) {
      actions.push({
        actionType: GuardConfigActionType.REGISTER_FUNCTION,
        data: encodeRegisterFunction(client, definitions, fn.signature, fn.operationName, [...fn.actions]),
      });
    }
    const targets = (existing.whitelisted.get(fn.selector.toLowerCase()) ?? []).map((t) => t.toLowerCase());
    if (!targets.includes(vault.toLowerCase())) {
      actions.push({
        actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
        data: encodeAddTargetToWhitelist(client, definitions, fn.selector, vault),
      });
    }
  }
  return actions;
}

export interface RoleGrant {
  role: Hex;
  selector: Hex;
  actions: readonly TxAction[];
}

/**
 * Who may do what. Agents appear nowhere: they are payees in the vault, not wallets in the Account.
 *
 * - PAYOUT_REQUESTER (settler): request a payout (time-delayed) and cancel a request.
 * - PAYOUT_APPROVER: approve after the timelock, or cancel.
 * - OWNER (cold): sign registry/caps changes (meta) or run them through the timelock.
 * - BROADCASTER (settler): submit owner-signed governance meta-txs. Cannot act alone.
 *
 * A wallet needs the action on BOTH the execution selector (vault function) and the handler
 * selector (the GuardController entry point). OWNER/BROADCASTER already hold the handler grants
 * from GuardControllerDefinitions; the custom roles get them here.
 */
export function roleGrants(): RoleGrant[] {
  const R = TxAction;
  return [
    // settler
    { role: PAYOUT_REQUESTER_ROLE, selector: PAYOUT_SELECTOR, actions: [R.EXECUTE_TIME_DELAY_REQUEST, R.EXECUTE_TIME_DELAY_CANCEL] },
    { role: PAYOUT_REQUESTER_ROLE, selector: GC.EXECUTE_WITH_TIMELOCK_SELECTOR, actions: [R.EXECUTE_TIME_DELAY_REQUEST] },
    { role: PAYOUT_REQUESTER_ROLE, selector: GC.CANCEL_TIMELOCK_EXECUTION_SELECTOR, actions: [R.EXECUTE_TIME_DELAY_CANCEL] },
    // approver
    { role: PAYOUT_APPROVER_ROLE, selector: PAYOUT_SELECTOR, actions: [R.EXECUTE_TIME_DELAY_APPROVE, R.EXECUTE_TIME_DELAY_CANCEL] },
    { role: PAYOUT_APPROVER_ROLE, selector: GC.APPROVE_TIMELOCK_EXECUTION_SELECTOR, actions: [R.EXECUTE_TIME_DELAY_APPROVE] },
    { role: PAYOUT_APPROVER_ROLE, selector: GC.CANCEL_TIMELOCK_EXECUTION_SELECTOR, actions: [R.EXECUTE_TIME_DELAY_CANCEL] },
    // owner: governance on registry and caps (meta-sign and execute must not share one grant)
    ...[SET_PAYEE_SELECTOR, SET_CAPS_SELECTOR].flatMap((selector) => [
      {
        role: OWNER_ROLE,
        selector,
        actions: [R.EXECUTE_TIME_DELAY_REQUEST, R.EXECUTE_TIME_DELAY_APPROVE, R.EXECUTE_TIME_DELAY_CANCEL, R.SIGN_META_REQUEST_AND_APPROVE],
      },
      { role: BROADCASTER_ROLE, selector, actions: [R.EXECUTE_META_REQUEST_AND_APPROVE] },
    ]),
  ];
}

/**
 * Role config batch. Atomic on-chain (the inner `executeRoleConfigBatch` reverts as a whole), so
 * "the requester role exists" implies the whole batch landed; `skip` makes re-runs a no-op.
 */
export function roleConfigPlan(
  client: PublicClient,
  definitions: Address,
  wallets: { settler: Address; approver: Address },
  skip: { requesterRoleExists: boolean; approverRoleExists: boolean; ownerGrantsExist: boolean },
): RoleConfigAction[] {
  const actions: RoleConfigAction[] = [];
  const add = (actionType: RoleConfigActionType, data: Hex) => actions.push({ actionType, data });
  const grants = roleGrants();
  const grantFor = (role: Hex) =>
    grants
      .filter((g) => g.role === role)
      .forEach((g) =>
        add(
          RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
          encodeAddFunctionToRole(client, definitions, g.role, {
            functionSelector: g.selector,
            grantedActionsBitmap: bitmap(g.actions),
            // Runtime-registered selectors and GuardController handlers both self-reference.
            handlerForSelectors: [g.selector],
          }),
        ),
      );

  if (!skip.requesterRoleExists) {
    add(RoleConfigActionType.CREATE_ROLE, encodeCreateRole(client, definitions, PAYOUT_REQUESTER_ROLE_NAME, 1n));
    add(RoleConfigActionType.ADD_WALLET, encodeAddWallet(client, definitions, PAYOUT_REQUESTER_ROLE, wallets.settler));
    grantFor(PAYOUT_REQUESTER_ROLE);
  }
  if (!skip.approverRoleExists) {
    add(RoleConfigActionType.CREATE_ROLE, encodeCreateRole(client, definitions, PAYOUT_APPROVER_ROLE_NAME, 1n));
    add(RoleConfigActionType.ADD_WALLET, encodeAddWallet(client, definitions, PAYOUT_APPROVER_ROLE, wallets.approver));
    grantFor(PAYOUT_APPROVER_ROLE);
  }
  if (!skip.ownerGrantsExist) {
    grantFor(OWNER_ROLE);
    grantFor(BROADCASTER_ROLE);
  }
  return actions;
}
