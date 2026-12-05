import {
  decodeErrorResult,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  toFunctionSelector,
  type Address,
  type Hex,
} from "viem";

/** ABI of contracts/src/PayoutVault.sol (hand-kept; `forge test` pins the gradeId encoding). */
export const payoutVaultAbi = [
  {
    type: "constructor",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token_", type: "address" },
      { name: "owner_", type: "address" },
      { name: "perPayoutCap_", type: "uint256" },
      { name: "epochCap_", type: "uint256" },
      { name: "epochLength_", type: "uint64" },
    ],
  },
  { type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "perPayoutCap", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "epochCap", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "epochLength", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] },
  { type: "function", name: "genesis", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] },
  { type: "function", name: "currentEpoch", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "isPayee",
    stateMutability: "view",
    inputs: [{ name: "payee", type: "address" }],
    outputs: [{ type: "bool" }],
  },
  {
    type: "function",
    name: "paid",
    stateMutability: "view",
    inputs: [{ name: "gradeId", type: "bytes32" }],
    outputs: [{ type: "bool" }],
  },
  {
    type: "function",
    name: "paidInEpoch",
    stateMutability: "view",
    inputs: [{ name: "epoch", type: "uint256" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "gradeId",
    stateMutability: "pure",
    inputs: [
      { name: "hcsTopicId", type: "string" },
      { name: "hcsSequenceNumber", type: "uint64" },
    ],
    outputs: [{ type: "bytes32" }],
  },
  {
    type: "function",
    name: "setPayee",
    stateMutability: "nonpayable",
    inputs: [
      { name: "payee", type: "address" },
      { name: "allowed", type: "bool" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "setCaps",
    stateMutability: "nonpayable",
    inputs: [
      { name: "perPayoutCap_", type: "uint256" },
      { name: "epochCap_", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "payout",
    stateMutability: "nonpayable",
    inputs: [
      { name: "payee", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "hcsTopicId", type: "string" },
      { name: "hcsSequenceNumber", type: "uint64" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "sweep",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "event",
    name: "Paid",
    inputs: [
      { name: "payee", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "gradeId", type: "bytes32", indexed: true },
      { name: "hcsTopicId", type: "string", indexed: false },
      { name: "hcsSequenceNumber", type: "uint64", indexed: false },
    ],
  },
  {
    type: "event",
    name: "PayeeSet",
    inputs: [
      { name: "payee", type: "address", indexed: true },
      { name: "allowed", type: "bool", indexed: false },
    ],
  },
  { type: "error", name: "NotOwner", inputs: [] },
  { type: "error", name: "NotPayee", inputs: [{ name: "payee", type: "address" }] },
  {
    type: "error",
    name: "OverPayoutCap",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "cap", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "OverEpochCap",
    inputs: [
      { name: "wouldBe", type: "uint256" },
      { name: "cap", type: "uint256" },
    ],
  },
  { type: "error", name: "AlreadyPaid", inputs: [{ name: "gradeId", type: "bytes32" }] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
] as const;

export const erc20Abi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

export const PAYOUT_SIGNATURE = "payout(address,uint256,string,uint64)";
export const SET_PAYEE_SIGNATURE = "setPayee(address,bool)";
export const SET_CAPS_SIGNATURE = "setCaps(uint256,uint256)";

export const PAYOUT_SELECTOR = toFunctionSelector(PAYOUT_SIGNATURE);
export const SET_PAYEE_SELECTOR = toFunctionSelector(SET_PAYEE_SIGNATURE);
export const SET_CAPS_SELECTOR = toFunctionSelector(SET_CAPS_SIGNATURE);

/** Operation names registered with the guard; operation types are keccak256(name). */
export const PAYOUT_OPERATION_NAME = "DOMINO_PAYOUT";
export const GOVERNANCE_OPERATION_NAME = "DOMINO_GOVERNANCE";
export const PAYOUT_OPERATION_TYPE = keccak256(new TextEncoder().encode(PAYOUT_OPERATION_NAME));
export const GOVERNANCE_OPERATION_TYPE = keccak256(new TextEncoder().encode(GOVERNANCE_OPERATION_NAME));

export interface PayoutCall {
  payee: Address;
  amountUnits: bigint;
  hcsTopicId: string;
  gradeSeq: bigint;
}

/** Mirrors `PayoutVault.gradeId`: keccak256(abi.encode(string hcsTopicId, uint64 hcsSequenceNumber)). */
export function gradeIdOf(hcsTopicId: string, gradeSeq: bigint | number): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "string" }, { type: "uint64" }], [hcsTopicId, BigInt(gradeSeq)]),
  );
}

/**
 * ABI-encoded arguments of `payout(...)` WITHOUT the selector. GuardController's
 * `executeWithTimeLock(target, value, selector, params, ...)` takes them separately and
 * rebuilds calldata as `selector ++ params` when executing.
 */
export function encodePayoutParams(call: PayoutCall): Hex {
  return encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }, { type: "string" }, { type: "uint64" }],
    [call.payee, call.amountUnits, call.hcsTopicId, call.gradeSeq],
  );
}

export function decodePayoutParams(params: Hex): PayoutCall {
  const calldata = (PAYOUT_SELECTOR + params.slice(2)) as Hex;
  const { args } = decodeFunctionData({ abi: payoutVaultAbi, data: calldata });
  const [payee, amountUnits, hcsTopicId, gradeSeq] = args as readonly [Address, bigint, string, bigint];
  return { payee, amountUnits, hcsTopicId, gradeSeq };
}

export function encodeSetPayeeParams(payee: Address, allowed: boolean): Hex {
  return encodeAbiParameters([{ type: "address" }, { type: "bool" }], [payee, allowed]);
}

export function encodeSetCapsParams(perPayoutCap: bigint, epochCap: bigint): Hex {
  return encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [perPayoutCap, epochCap]);
}

/** Full calldata, for reference/tests. */
export function payoutCalldata(call: PayoutCall): Hex {
  return encodeFunctionData({
    abi: payoutVaultAbi,
    functionName: "payout",
    args: [call.payee, call.amountUnits, call.hcsTopicId, call.gradeSeq],
  });
}

/** Human-readable reason for a vault revert payload (the `TxExecutionResult.result` bytes of a FAILED record). */
export function describeVaultRevert(data: Hex | undefined): string {
  if (!data || data === "0x") return "inner call reverted without data (out of gas or non-vault failure)";
  try {
    const decoded = decodeErrorResult({ abi: payoutVaultAbi, data });
    const args = (decoded.args ?? []) as readonly unknown[];
    return args.length ? `${decoded.errorName}(${args.map(String).join(", ")})` : decoded.errorName;
  } catch {
    return `unknown revert ${data.slice(0, 10)}`;
  }
}

/** PayoutVault custom error name for a revert payload (e.g. "NotPayee"), or undefined when not a vault error. */
export function vaultRevertName(data: Hex | undefined): string | undefined {
  if (!data || data === "0x") return undefined;
  try {
    return decodeErrorResult({ abi: payoutVaultAbi, data }).errorName;
  } catch {
    return undefined;
  }
}
