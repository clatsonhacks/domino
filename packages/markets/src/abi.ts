import { parseAbi } from "viem";

export const factoryAbi = parseAbi([
  "function collateral() view returns (address)",
  "function marketCount() view returns (uint256)",
  "function markets(uint256) view returns (address)",
  "function create((address resolver, address feeRecipient, uint8 nodeCount, uint16 feeBps, uint256 b, uint256 deposit, string chainId, bytes32 specHash, uint256[] openingProbs) p) payable returns (address market)",
  "event MarketCreated(address indexed market, address indexed creator, string chainId, bytes32 specHash, uint8 nodeCount, address resolver, uint256 b, uint256 deposit)",
  "error DepositTooSmall(uint256 deposit, uint256 required)",
]);

export const marketAbi = parseAbi([
  "function status() view returns (uint8)",
  "function alive() view returns (uint64)",
  "function resolvedMask() view returns (uint8)",
  "function outcomeMask() view returns (uint8)",
  "function finalState() view returns (uint8)",
  "function nodeCount() view returns (uint8)",
  "function numStates() view returns (uint8)",
  "function b() view returns (uint256)",
  "function feeBps() view returns (uint16)",
  "function lossBound() view returns (uint256)",
  "function chainId() view returns (string)",
  "function specHash() view returns (bytes32)",
  "function resolver() view returns (address)",
  "function creator() view returns (address)",
  "function feeRecipient() view returns (address)",
  "function totalWeight() view returns (uint256)",
  "function feesAccrued() view returns (uint256)",
  "function nodePrices() view returns (uint256[])",
  "function statePrices() view returns (uint256[])",
  "function eventPrice(uint64 e) view returns (uint256)",
  "function nodeEvent(uint8 node, bool happened) view returns (uint64)",
  "function quoteBuy(uint64 e, uint256 amount) view returns (uint256 cost, uint256 fee)",
  "function quoteSell(uint64 e, uint256 amount) view returns (uint256 proceeds, uint256 fee)",
  "function shares(address user, uint8 state) view returns (uint256)",
  "function spent(address user) view returns (int256)",
  "function buy(uint64 e, uint256 amount, uint256 maxCost) payable returns (uint256 total)",
  "function isNative() view returns (bool)",
  "function associateCollateral() returns (bool ok)",
  "function sell(uint64 e, uint256 amount, uint256 minProceeds) returns (uint256 net)",
  "function resolveNode(uint8 node, bool happened)",
  "function cancel()",
  "function redeem() returns (uint256)",
  "function refund() returns (uint256)",
  "function claimCreator() returns (uint256)",
  "function claimFees() returns (uint256)",
  "event Trade(address indexed user, bool indexed isBuy, uint64 eventMask, uint256 shares, uint256 collateralAmount, uint256 fee)",
  "event NodeResolved(uint8 indexed node, bool happened, uint64 aliveStates)",
  "event Settled(uint8 finalState)",
  "event Cancelled(uint256 refundScale)",
  "error NotResolver()",
  "error WrongStatus()",
  "error BadParams()",
  "error NoAliveStates()",
  "error TradeTooLarge()",
  "error Slippage()",
  "error NotEnoughShares()",
  "error WeightRange()",
  "error NothingToClaim()",
  "error TransferFailed()",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

export const STATUS = ["Pending", "Open", "Settled", "Cancelled"] as const;
export type MarketStatus = (typeof STATUS)[number];

/** Domino's test dollar (contracts/src/TestUSDC.sol): anyone may claim 1,000 tUSDC a day. */
export const testDollarAbi = parseAbi(["function faucet()", "function lastFaucet(address) view returns (uint256)"]);
