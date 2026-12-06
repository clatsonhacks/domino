// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {wadExp, wadLn} from "./vendor/SignedWadMath.sol";

interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/**
 * @title DominoMarket
 * @notice One combinatorial prediction market over a Domino chain of up to 6 linked yes/no events.
 *
 * The outcome space is every path through the chain: with n nodes there are 2^n states, and state s
 * has bit i set when node i happened. A single logarithmic market scoring rule (LMSR) prices all
 * states, so every headline ("BTC down") and every conditional or compound event ("ETH down AND
 * BTC down", "NOT gold down") is priced consistently and cannot be arbitraged against another.
 *
 * Trading: an *event* is a uint64 bitmap of states. Buying `d` shares of an event pays 1 collateral
 * unit per share if the final state is in the event. The price of an event is the sum of its states'
 * probabilities.
 *
 * Domino effect: when the resolver reports a node's outcome, every state that contradicts it is
 * removed and the remaining prices renormalise, so downstream markets reprice the instant an
 * upstream event resolves. Once every node is resolved the single surviving state is the result.
 *
 * Opening prices come from the creator (Domino seeds them with the agents' joint forecast).
 * The creator's deposit must cover the market maker's worst-case loss, b * ln(1 / p_min), where
 * p_min is the smallest opening state probability.
 *
 * Implementation: instead of quantities q_i the contract stores weights e_i = exp(q_i / b) and their
 * sum S, so a trade needs one exp, one ln and O(|event|) multiplications. Cost of a trade is
 * b * ln(S_after / S_before). Buys round the cost up, sells round proceeds down.
 *
 * Trust: the `resolver` alone reports outcomes (v1 has no challenge window; use a governed account
 * as the resolver).
 *
 * Collateral: with `collateral == address(0)` the market runs on the chain's native coin (HBAR on
 * Hedera: amounts are tinybars, so 1 share pays 1e8 tinybars = 1 HBAR). Buys are paid with
 * msg.value (any excess is returned), sells, redemptions and refunds are paid in HBAR.
 * Otherwise `collateral` is an ERC-20. On Hedera that is an HTS token such as Circle's USDC
 * (0.0.429274 on testnet) through its ERC-20 facade; a contract must be associated with an HTS
 * token before it can hold it, so the factory calls `associateCollateral()` on every new market.
 */
contract DominoMarket {
    enum Status {
        Pending,
        Open,
        Settled,
        Cancelled
    }

    struct Params {
        address collateral;
        address creator;
        address resolver;
        address feeRecipient;
        uint8 nodeCount;
        uint16 feeBps;
        uint256 b; // liquidity parameter in collateral base units
        string chainId;
        bytes32 specHash;
        uint256[] openingProbs; // WAD, one per state (length 2^nodeCount), index bit i = node i happened
    }

    uint256 internal constant WAD = 1e18;
    uint256 internal constant MAX_X = 20e18; // |shares / b| per trade
    uint256 internal constant MAX_WEIGHT = 1e36;
    uint256 internal constant MAX_FEE_BPS = 500;
    uint8 public constant MAX_NODES = 6;

    IERC20Min public immutable collateral;
    address public immutable creator;
    address public immutable resolver;
    address public immutable feeRecipient;
    uint8 public immutable nodeCount;
    uint8 public immutable numStates;
    uint16 public immutable feeBps;
    uint256 public immutable b;
    uint256 public immutable lossBound;
    bytes32 public immutable specHash;
    string public chainId;

    Status public status;
    uint64 public alive; // bitmap of states still possible
    uint8 public resolvedMask; // bit i: node i resolved
    uint8 public outcomeMask; // bit i: node i happened (valid where resolvedMask bit set)
    uint8 public finalState;

    uint256[] internal weight; // e_i
    uint256 public totalWeight; // S = sum of weights of alive states
    uint256[64] public totalShares;
    mapping(address => mapping(uint8 => uint256)) public shares;
    mapping(address => int256) public spent; // net collateral paid by a user, including fees
    uint256 public posSpent; // sum over users of max(spent, 0)
    uint256 public feesAccrued;

    uint256 public creatorClaim;
    uint256 public feeClaim;
    bool public creatorClaimed;
    bool public feeClaimed;
    uint256 public refundScale; // WAD, set on cancel
    mapping(address => bool) public refunded;

    uint256 private _lock = 1;

    event Opened(address indexed creator, uint256 lossBound);
    event Trade(address indexed user, bool indexed isBuy, uint64 eventMask, uint256 shares, uint256 collateralAmount, uint256 fee);
    event NodeResolved(uint8 indexed node, bool happened, uint64 aliveStates);
    event Settled(uint8 finalState);
    event Cancelled(uint256 refundScale);
    event Redeemed(address indexed user, uint256 amount);
    event Refunded(address indexed user, uint256 amount);
    event Claimed(address indexed to, uint256 amount, bool fees);

    error NotResolver();
    error WrongStatus();
    error BadParams();
    error NoAliveStates();
    error TradeTooLarge();
    error Slippage();
    error NotEnoughShares();
    error WeightRange();
    error NothingToClaim();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(Params memory p) {
        if (p.nodeCount < 2 || p.nodeCount > MAX_NODES) revert BadParams();
        uint256 n = uint256(1) << p.nodeCount;
        if (p.openingProbs.length != n || p.b == 0 || p.feeBps > MAX_FEE_BPS) revert BadParams();
        if (p.creator == address(0) || p.resolver == address(0) || p.feeRecipient == address(0)) revert BadParams();

        collateral = IERC20Min(p.collateral);
        creator = p.creator;
        resolver = p.resolver;
        feeRecipient = p.feeRecipient;
        nodeCount = p.nodeCount;
        numStates = uint8(n);
        feeBps = p.feeBps;
        b = p.b;
        specHash = p.specHash;
        chainId = p.chainId;

        uint256 s0;
        uint256 minW = type(uint256).max;
        for (uint256 i; i < n; ++i) {
            uint256 w = p.openingProbs[i];
            if (w == 0 || w > WAD) revert BadParams();
            weight.push(w);
            s0 += w;
            if (w < minW) minW = w;
        }
        // Every opening probability must be at least 0.1% of the total: bounds the maker's loss.
        if (minW * 1000 < s0) revert BadParams();
        totalWeight = s0;
        alive = n == 64 ? type(uint64).max : uint64((uint256(1) << n) - 1);

        // worst-case loss of the market maker = b * ln(S0 / w_min), rounded up
        uint256 lnr = uint256(wadLn(int256((s0 * WAD) / minW)));
        lossBound = (p.b * lnr + WAD - 1) / WAD;
        status = Status.Pending;
    }

    // ------------------------------------------------------------------ setup

    /// @notice True when the market runs on the native coin (HBAR) rather than a token.
    function isNative() public view returns (bool) {
        return address(collateral) == address(0);
    }

    /// @notice Associate this market with its collateral token (HIP-719 `associate()` on the HTS
    /// token facade), so it can receive it. Needed on Hedera; elsewhere the call fails harmlessly
    /// (a plain ERC-20 has no `associate`). Anyone may call it; it only ever affects this market.
    /// @return ok whether the token accepted the association
    function associateCollateral() external returns (bool ok) {
        if (isNative()) return false;
        bytes memory data;
        (ok, data) = address(collateral).call(abi.encodeWithSignature("associate()"));
        // HIP-719 returns an int64 response code; 22 = SUCCESS, 194 = already associated
        if (ok && data.length >= 32) {
            int256 code = abi.decode(data, (int256));
            ok = code == 22 || code == 194;
        }
    }

    /// @notice Open trading once the maker's worst-case loss is covered by the collateral held.
    /// In native mode the deposit is sent with this call.
    function activate() external payable {
        if (status != Status.Pending) revert WrongStatus();
        if (msg.value != 0 && !isNative()) revert BadParams();
        if (_balance() < lossBound) revert BadParams();
        status = Status.Open;
        emit Opened(creator, lossBound);
    }

    // ----------------------------------------------------------------- views

    /// @notice Bitmap of states in which node `node` did (or did not) happen.
    function nodeEvent(uint8 node, bool happened) public view returns (uint64 e) {
        for (uint256 s; s < numStates; ++s) {
            if (((s >> node) & 1 == 1) == happened) e |= uint64(1) << s;
        }
    }

    /// @notice Probability (WAD) of an event, given the states still possible.
    function eventPrice(uint64 e) public view returns (uint256) {
        uint64 a = e & alive;
        if (a == 0 || totalWeight == 0) return 0;
        return (_sumWeights(a) * WAD) / totalWeight;
    }

    /// @notice P(node happened), WAD, for every node.
    function nodePrices() external view returns (uint256[] memory out) {
        out = new uint256[](nodeCount);
        for (uint8 i; i < nodeCount; ++i) out[i] = eventPrice(nodeEvent(i, true));
    }

    /// @notice Probability of every state, WAD (0 for removed states).
    function statePrices() external view returns (uint256[] memory out) {
        out = new uint256[](numStates);
        if (totalWeight == 0) return out;
        for (uint256 s; s < numStates; ++s) {
            if ((alive >> s) & 1 == 1) out[s] = (weight[s] * WAD) / totalWeight;
        }
    }

    function stateWeight(uint8 s) external view returns (uint256) {
        return weight[s];
    }

    /// @notice Cost and fee to buy `amount` shares of `e`.
    function quoteBuy(uint64 e, uint256 amount) external view returns (uint256 cost, uint256 fee) {
        (cost,,,) = _buyMath(e & alive, amount);
        fee = _fee(cost);
    }

    /// @notice Proceeds and fee for selling `amount` shares of `e`.
    function quoteSell(uint64 e, uint256 amount) external view returns (uint256 proceeds, uint256 fee) {
        (proceeds,,,) = _sellMath(e & alive, amount);
        fee = _fee(proceeds);
    }

    // --------------------------------------------------------------- trading

    function buy(uint64 e, uint256 amount, uint256 maxCost) external payable nonReentrant returns (uint256 total) {
        if (status != Status.Open) revert WrongStatus();
        uint64 a = e & alive;
        (uint256 cost, uint256 newS, uint256 k,) = _buyMath(a, amount);
        uint256 fee = _fee(cost);
        total = cost + fee;
        if (total > maxCost) revert Slippage();

        // effects
        for (uint256 s; s < numStates; ++s) {
            if ((a >> s) & 1 == 0) continue;
            uint256 w = weight[s];
            uint256 nw = w + (w * (k - WAD)) / WAD;
            if (nw >= MAX_WEIGHT) revert WeightRange();
            weight[s] = nw;
            shares[msg.sender][uint8(s)] += amount;
            totalShares[s] += amount;
        }
        totalWeight = newS;
        feesAccrued += fee;
        _addSpent(msg.sender, int256(total));

        _pull(msg.sender, total);
        emit Trade(msg.sender, true, a, amount, cost, fee);
        // native: return whatever was sent above the price (the slippage margin)
        if (msg.value > total) _push(msg.sender, msg.value - total);
    }

    function sell(uint64 e, uint256 amount, uint256 minProceeds) external nonReentrant returns (uint256 net) {
        if (status != Status.Open) revert WrongStatus();
        uint64 a = e & alive;
        (uint256 proceeds, uint256 newS, uint256 kInv,) = _sellMath(a, amount);
        uint256 fee = _fee(proceeds);
        net = proceeds - fee;
        if (net < minProceeds) revert Slippage();

        for (uint256 s; s < numStates; ++s) {
            if ((a >> s) & 1 == 0) continue;
            if (shares[msg.sender][uint8(s)] < amount) revert NotEnoughShares();
            uint256 nw = (weight[s] * kInv) / WAD;
            if (nw == 0) revert WeightRange();
            weight[s] = nw;
            shares[msg.sender][uint8(s)] -= amount;
            totalShares[s] -= amount;
        }
        totalWeight = newS;
        feesAccrued += fee;
        _addSpent(msg.sender, -int256(net));

        _push(msg.sender, net);
        emit Trade(msg.sender, false, a, amount, proceeds, fee);
    }

    // ------------------------------------------------------------ resolution

    /// @notice Report whether node `node` happened. Removes every contradicting state.
    function resolveNode(uint8 node, bool happened) external {
        if (msg.sender != resolver) revert NotResolver();
        if (status != Status.Open) revert WrongStatus();
        if (node >= nodeCount || (resolvedMask >> node) & 1 == 1) revert BadParams();

        resolvedMask |= uint8(1) << node;
        if (happened) outcomeMask |= uint8(1) << node;

        uint64 a = alive;
        uint256 s_ = totalWeight;
        for (uint256 s; s < numStates; ++s) {
            if ((a >> s) & 1 == 0) continue;
            if (((s >> node) & 1 == 1) != happened) {
                a &= ~(uint64(1) << s);
                s_ -= weight[s];
            }
        }
        alive = a;
        totalWeight = s_;
        emit NodeResolved(node, happened, a);

        if (resolvedMask == uint8((1 << nodeCount) - 1)) _settle();
    }

    /// @notice Cancel the market (e.g. an invalid oracle print). Users get their net spend back,
    /// scaled down pro rata if the pool cannot cover it; the creator gets the rest.
    function cancel() external {
        if (msg.sender != resolver) revert NotResolver();
        if (status != Status.Open) revert WrongStatus();
        status = Status.Cancelled;
        uint256 bal = _balance();
        uint256 scale = posSpent == 0 || bal >= posSpent ? WAD : (bal * WAD) / posSpent;
        refundScale = scale;
        creatorClaim = bal - (posSpent * scale) / WAD;
        feesAccrued = 0;
        emit Cancelled(scale);
    }

    function _settle() internal {
        finalState = outcomeMask;
        status = Status.Settled;
        uint256 bal = _balance();
        uint256 need = totalShares[finalState] + feesAccrued;
        creatorClaim = bal > need ? bal - need : 0;
        feeClaim = feesAccrued;
        emit Settled(finalState);
    }

    // ------------------------------------------------------------ settlement

    function redeem() external nonReentrant returns (uint256 amount) {
        if (status != Status.Settled) revert WrongStatus();
        amount = shares[msg.sender][finalState];
        if (amount == 0) revert NothingToClaim();
        shares[msg.sender][finalState] = 0;
        _push(msg.sender, amount);
        emit Redeemed(msg.sender, amount);
    }

    function refund() external nonReentrant returns (uint256 amount) {
        if (status != Status.Cancelled) revert WrongStatus();
        int256 sp = spent[msg.sender];
        if (sp <= 0 || refunded[msg.sender]) revert NothingToClaim();
        refunded[msg.sender] = true;
        amount = (uint256(sp) * refundScale) / WAD;
        if (amount == 0) revert NothingToClaim();
        _push(msg.sender, amount);
        emit Refunded(msg.sender, amount);
    }

    /// @notice Pay the creator what the market maker kept (deposit + trading income - payouts - fees).
    function claimCreator() external nonReentrant returns (uint256 amount) {
        if (status != Status.Settled && status != Status.Cancelled) revert WrongStatus();
        if (creatorClaimed || creatorClaim == 0) revert NothingToClaim();
        creatorClaimed = true;
        amount = creatorClaim;
        _push(creator, amount);
        emit Claimed(creator, amount, false);
    }

    function claimFees() external nonReentrant returns (uint256 amount) {
        if (status != Status.Settled) revert WrongStatus();
        if (feeClaimed || feeClaim == 0) revert NothingToClaim();
        feeClaimed = true;
        amount = feeClaim;
        _push(feeRecipient, amount);
        emit Claimed(feeRecipient, amount, true);
    }

    // -------------------------------------------------------------- internals

    function _sumWeights(uint64 a) internal view returns (uint256 sum) {
        for (uint256 s; s < numStates; ++s) {
            if ((a >> s) & 1 == 1) sum += weight[s];
        }
    }

    /// @return cost collateral units (rounded up), newS the new total weight, k = exp(amount / b) in WAD.
    function _buyMath(uint64 a, uint256 amount) internal view returns (uint256 cost, uint256 newS, uint256 k, uint256 sumE) {
        if (a == 0) revert NoAliveStates();
        if (amount == 0) revert BadParams();
        uint256 x = (amount * WAD) / b;
        if (x > MAX_X) revert TradeTooLarge();
        k = uint256(wadExp(int256(x)));
        // new total weight: sum of per-state floor(w * (k - 1)) increments, exactly as applied
        newS = totalWeight;
        for (uint256 s; s < numStates; ++s) {
            if ((a >> s) & 1 == 1) {
                uint256 w = weight[s];
                sumE += w;
                newS += (w * (k - WAD)) / WAD;
            }
        }
        uint256 lnr = uint256(wadLn(int256((newS * WAD) / totalWeight)));
        cost = (b * lnr + WAD - 1) / WAD;
        if (cost == 0) cost = 1;
    }

    /// @return proceeds collateral units (rounded down), newS the new total weight, kInv = exp(-amount / b) in WAD.
    function _sellMath(uint64 a, uint256 amount) internal view returns (uint256 proceeds, uint256 newS, uint256 kInv, uint256 sumE) {
        if (a == 0) revert NoAliveStates();
        if (amount == 0) revert BadParams();
        uint256 x = (amount * WAD) / b;
        if (x > MAX_X) revert TradeTooLarge();
        kInv = uint256(wadExp(-int256(x)));
        newS = totalWeight;
        for (uint256 s; s < numStates; ++s) {
            if ((a >> s) & 1 == 1) {
                uint256 w = weight[s];
                sumE += w;
                newS -= w - (w * kInv) / WAD;
            }
        }
        if (newS == 0) revert WeightRange();
        uint256 lnr = uint256(wadLn(int256((totalWeight * WAD) / newS)));
        proceeds = (b * lnr) / WAD;
    }

    function _fee(uint256 amount) internal view returns (uint256) {
        return (amount * feeBps + 9999) / 10000;
    }

    function _addSpent(address user, int256 delta) internal {
        int256 before = spent[user];
        int256 afterV = before + delta;
        spent[user] = afterV;
        uint256 b4 = before > 0 ? uint256(before) : 0;
        uint256 af = afterV > 0 ? uint256(afterV) : 0;
        posSpent = posSpent + af - b4;
    }

    function _balance() internal view returns (uint256) {
        return isNative() ? address(this).balance : collateral.balanceOf(address(this));
    }

    function _pull(address from, uint256 amount) internal {
        if (isNative()) {
            if (msg.value < amount) revert TransferFailed();
            return;
        }
        if (msg.value != 0) revert TransferFailed();
        (bool ok, bytes memory data) = address(collateral).call(abi.encodeWithSelector(IERC20Min.transferFrom.selector, from, address(this), amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _push(address to, uint256 amount) internal {
        if (isNative()) {
            (bool sent,) = payable(to).call{value: amount}("");
            if (!sent) revert TransferFailed();
            return;
        }
        (bool ok, bytes memory data) = address(collateral).call(abi.encodeWithSelector(IERC20Min.transfer.selector, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}

/// @notice Creates and registers markets. Native (collateral 0): the deposit is msg.value.
/// Token: the creator approves this factory for the deposit.
contract DominoMarketFactory {
    IERC20Min public immutable collateral;
    address[] public markets;

    struct CreateParams {
        address resolver;
        address feeRecipient;
        uint8 nodeCount;
        uint16 feeBps;
        uint256 b;
        uint256 deposit;
        string chainId;
        bytes32 specHash;
        uint256[] openingProbs;
    }

    event MarketCreated(
        address indexed market,
        address indexed creator,
        string chainId,
        bytes32 specHash,
        uint8 nodeCount,
        address resolver,
        uint256 b,
        uint256 deposit
    );

    error DepositTooSmall(uint256 deposit, uint256 required);
    error TransferFailed();

    constructor(address collateral_) {
        collateral = IERC20Min(collateral_);
    }

    function marketCount() external view returns (uint256) {
        return markets.length;
    }

    function create(CreateParams calldata p) external payable returns (address market) {
        DominoMarket m = new DominoMarket(
            DominoMarket.Params({
                collateral: address(collateral),
                creator: msg.sender,
                resolver: p.resolver,
                feeRecipient: p.feeRecipient,
                nodeCount: p.nodeCount,
                feeBps: p.feeBps,
                b: p.b,
                chainId: p.chainId,
                specHash: p.specHash,
                openingProbs: p.openingProbs
            })
        );
        uint256 required = m.lossBound();
        if (p.deposit < required) revert DepositTooSmall(p.deposit, required);
        if (address(collateral) == address(0)) {
            if (msg.value != p.deposit) revert TransferFailed();
            m.activate{value: msg.value}();
        } else {
            if (msg.value != 0) revert TransferFailed();
            m.associateCollateral(); // Hedera HTS tokens (USDC); a no-op for plain ERC-20s
            (bool ok, bytes memory data) = address(collateral).call(abi.encodeWithSelector(IERC20Min.transferFrom.selector, msg.sender, address(m), p.deposit));
            if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
            m.activate();
        }
        market = address(m);
        markets.push(market);
        emit MarketCreated(market, msg.sender, p.chainId, p.specHash, p.nodeCount, p.resolver, p.b, p.deposit);
    }
}
