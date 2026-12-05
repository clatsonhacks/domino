// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DominoMarket, DominoMarketFactory} from "../src/DominoMarket.sol";

contract MockUSDC {
    string public name = "Mock USDC";
    uint8 public decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract DominoMarketTest is Test {
    MockUSDC usdc;
    DominoMarketFactory factory;
    DominoMarket market;

    address creator = address(0xC0);
    address resolver = address(0xE5);
    address feeTo = address(0xFE);
    address alice = address(0xA1);
    address bob = address(0xB0);

    uint256 constant B = 100e6; // 100 USDC
    uint256 constant WAD = 1e18;

    // 3-node chain: node0 root, node1 child of node0, node2 child of node1
    uint256 constant P_ROOT = 0.4e18;
    uint256 constant P_C1_GIVEN_ROOT = 0.7e18;
    uint256 constant P_C1_GIVEN_NOT = 0.2e18;
    uint256 constant P_C2_GIVEN_C1 = 0.6e18;
    uint256 constant P_C2_GIVEN_NOT_C1 = 0.3e18;

    function _opening() internal pure returns (uint256[] memory p) {
        p = new uint256[](8);
        for (uint256 s; s < 8; ++s) {
            bool n0 = s & 1 == 1;
            bool n1 = (s >> 1) & 1 == 1;
            bool n2 = (s >> 2) & 1 == 1;
            uint256 pr = n0 ? P_ROOT : WAD - P_ROOT;
            uint256 c1 = n0 ? P_C1_GIVEN_ROOT : P_C1_GIVEN_NOT;
            pr = (pr * (n1 ? c1 : WAD - c1)) / WAD;
            uint256 c2 = n1 ? P_C2_GIVEN_C1 : P_C2_GIVEN_NOT_C1;
            pr = (pr * (n2 ? c2 : WAD - c2)) / WAD;
            p[s] = pr;
        }
    }

    function _create(uint16 feeBps) internal returns (DominoMarket m) {
        DominoMarketFactory.CreateParams memory cp = DominoMarketFactory.CreateParams({
            resolver: resolver,
            feeRecipient: feeTo,
            nodeCount: 3,
            feeBps: feeBps,
            b: B,
            deposit: 500e6,
            chainId: "test-chain",
            specHash: keccak256("spec"),
            openingProbs: _opening()
        });
        vm.prank(creator);
        m = DominoMarket(factory.create(cp));
    }

    function setUp() public {
        usdc = new MockUSDC();
        factory = new DominoMarketFactory(address(usdc));
        usdc.mint(creator, 1_000e6);
        vm.prank(creator);
        usdc.approve(address(factory), type(uint256).max);
        market = _create(0);
        usdc.mint(alice, 100_000e6);
        usdc.mint(bob, 100_000e6);
        vm.prank(alice);
        usdc.approve(address(market), type(uint256).max);
        vm.prank(bob);
        usdc.approve(address(market), type(uint256).max);
    }

    // --------------------------------------------------------------- opening

    function test_opening_prices_match_the_forecast() public view {
        uint256[] memory np = market.nodePrices();
        assertApproxEqAbs(np[0], 0.4e18, 1e6);
        // P(c1) = 0.4*0.7 + 0.6*0.2 = 0.40
        assertApproxEqAbs(np[1], 0.4e18, 1e6);
        // P(c2) = P(c1)*0.6 + P(not c1)*0.3 = 0.24 + 0.18 = 0.42
        assertApproxEqAbs(np[2], 0.42e18, 1e6);
        uint256[] memory sp = market.statePrices();
        uint256 sum;
        for (uint256 i; i < sp.length; ++i) sum += sp[i];
        assertApproxEqAbs(sum, WAD, 10);
        assertEq(uint8(market.status()), uint8(DominoMarket.Status.Open));
    }

    function test_deposit_must_cover_the_loss_bound() public {
        DominoMarketFactory.CreateParams memory cp = DominoMarketFactory.CreateParams({
            resolver: resolver,
            feeRecipient: feeTo,
            nodeCount: 3,
            feeBps: 0,
            b: B,
            deposit: 1e6,
            chainId: "x",
            specHash: 0,
            openingProbs: _opening()
        });
        vm.prank(creator);
        vm.expectRevert();
        factory.create(cp);
        // bound = b * ln(1 / p_min) with p_min = 0.036
        assertApproxEqRel(market.lossBound(), 335e6, 0.01e18);
    }

    function test_rejects_degenerate_opening_probabilities() public {
        uint256[] memory p = _opening();
        p[0] = 1e12; // below 0.1% of the total
        DominoMarketFactory.CreateParams memory cp = DominoMarketFactory.CreateParams({
            resolver: resolver, feeRecipient: feeTo, nodeCount: 3, feeBps: 0, b: B, deposit: 500e6, chainId: "x", specHash: 0, openingProbs: p
        });
        vm.prank(creator);
        vm.expectRevert(DominoMarket.BadParams.selector);
        factory.create(cp);
    }

    // --------------------------------------------------------------- trading

    function test_buying_moves_the_price_toward_the_event() public {
        uint64 e = market.nodeEvent(2, true);
        uint256 before = market.eventPrice(e);
        vm.prank(alice);
        uint256 paid = market.buy(e, 50e6, type(uint256).max);
        uint256 afterP = market.eventPrice(e);
        assertGt(afterP, before);
        // paid is between 50 * old price and 50 * new price
        assertGt(paid, (50e6 * before) / WAD);
        assertLt(paid, (50e6 * afterP) / WAD + 1);
    }

    function test_linked_event_repricing_is_consistent() public {
        // Buying "node1 happened" must raise "node1 and node2" and lower "not node1".
        uint64 n1 = market.nodeEvent(1, true);
        uint64 n2 = market.nodeEvent(2, true);
        uint64 both = n1 & n2;
        uint256 pBoth = market.eventPrice(both);
        uint256 pNot = market.eventPrice(market.nodeEvent(1, false));
        vm.prank(alice);
        market.buy(n1, 80e6, type(uint256).max);
        assertGt(market.eventPrice(both), pBoth);
        assertLt(market.eventPrice(market.nodeEvent(1, false)), pNot);
        // complementary events always sum to 1
        assertApproxEqAbs(market.eventPrice(n1) + market.eventPrice(market.nodeEvent(1, false)), WAD, 10);
    }

    function test_round_trip_never_makes_money() public {
        uint64 e = market.nodeEvent(1, true);
        uint256 beforeBal = usdc.balanceOf(alice);
        vm.startPrank(alice);
        market.buy(e, 70e6, type(uint256).max);
        market.sell(e, 70e6, 0);
        vm.stopPrank();
        uint256 afterBal = usdc.balanceOf(alice);
        assertLe(afterBal, beforeBal);
        assertLe(beforeBal - afterBal, 3); // only rounding dust, no fee
    }

    function test_path_independence() public {
        uint64 e = market.nodeEvent(2, true);
        DominoMarket m2 = _create(0);
        vm.prank(alice);
        usdc.approve(address(m2), type(uint256).max);
        vm.prank(alice);
        uint256 once = market.buy(e, 120e6, type(uint256).max);
        vm.startPrank(alice);
        uint256 twice = m2.buy(e, 50e6, type(uint256).max) + m2.buy(e, 70e6, type(uint256).max);
        vm.stopPrank();
        assertApproxEqAbs(once, twice, 4);
    }

    function test_slippage_and_size_limits() public {
        uint64 e = market.nodeEvent(0, true);
        vm.prank(alice);
        vm.expectRevert(DominoMarket.Slippage.selector);
        market.buy(e, 10e6, 1);
        vm.prank(alice);
        vm.expectRevert(DominoMarket.TradeTooLarge.selector);
        market.buy(e, 21 * B, type(uint256).max);
        vm.prank(alice);
        vm.expectRevert(DominoMarket.NotEnoughShares.selector);
        market.sell(e, 1e6, 0);
    }

    function test_fees_accrue_and_are_paid_after_settlement() public {
        DominoMarket m = _create(100); // 1%
        vm.prank(alice);
        usdc.approve(address(m), type(uint256).max);
        uint64 e = m.nodeEvent(0, true);
        vm.prank(alice);
        m.buy(e, 100e6, type(uint256).max);
        assertGt(m.feesAccrued(), 0);
        _resolveAll(m, true, true, true);
        vm.prank(address(0x1234));
        uint256 f = m.claimFees();
        assertEq(usdc.balanceOf(feeTo), f);
        assertGt(f, 0);
    }

    // ------------------------------------------------------------ resolution

    function test_domino_effect_downstream_reprices_when_upstream_resolves() public {
        // With no trades, after the root resolves true the child's price is exactly P(child | root).
        vm.prank(resolver);
        market.resolveNode(0, true);
        assertEq(market.eventPrice(market.nodeEvent(0, true)), WAD);
        assertApproxEqAbs(market.eventPrice(market.nodeEvent(1, true)), P_C1_GIVEN_ROOT, 1e6);
        // then child resolves false -> grandchild is P(c2 | not c1)
        vm.prank(resolver);
        market.resolveNode(1, false);
        assertApproxEqAbs(market.eventPrice(market.nodeEvent(2, true)), P_C2_GIVEN_NOT_C1, 1e6);
    }

    function test_trading_continues_on_surviving_states() public {
        vm.prank(resolver);
        market.resolveNode(0, true);
        uint64 e = market.nodeEvent(1, true);
        vm.prank(alice);
        market.buy(e, 20e6, type(uint256).max);
        assertGt(market.eventPrice(e), P_C1_GIVEN_ROOT);
        // an event made only of removed states cannot be traded
        uint64 dead = market.nodeEvent(0, false);
        vm.prank(alice);
        vm.expectRevert(DominoMarket.NoAliveStates.selector);
        market.buy(dead, 1e6, type(uint256).max);
    }

    function test_only_the_resolver_resolves_and_only_once() public {
        vm.expectRevert(DominoMarket.NotResolver.selector);
        market.resolveNode(0, true);
        vm.startPrank(resolver);
        market.resolveNode(0, true);
        vm.expectRevert(DominoMarket.BadParams.selector);
        market.resolveNode(0, false);
        vm.stopPrank();
    }

    function test_winner_redeems_and_loser_cannot() public {
        uint64 yes = market.nodeEvent(2, true);
        uint64 no = market.nodeEvent(2, false);
        vm.prank(alice);
        market.buy(yes, 100e6, type(uint256).max);
        vm.prank(bob);
        market.buy(no, 100e6, type(uint256).max);
        _resolveAll(market, true, true, true); // node2 happened
        vm.prank(alice);
        assertEq(market.redeem(), 100e6);
        vm.prank(bob);
        vm.expectRevert(DominoMarket.NothingToClaim.selector);
        market.redeem();
        // trading is closed
        vm.prank(alice);
        vm.expectRevert(DominoMarket.WrongStatus.selector);
        market.buy(yes, 1e6, type(uint256).max);
    }

    function test_cancel_refunds_net_spend_and_returns_the_rest_to_the_creator() public {
        uint64 e = market.nodeEvent(1, true);
        vm.prank(alice);
        uint256 paid = market.buy(e, 60e6, type(uint256).max);
        vm.prank(resolver);
        market.cancel();
        uint256 before = usdc.balanceOf(alice);
        vm.prank(alice);
        uint256 got = market.refund();
        assertEq(got, paid);
        assertEq(usdc.balanceOf(alice) - before, paid);
        vm.prank(creator);
        market.claimCreator();
        assertEq(usdc.balanceOf(address(market)), 0);
        vm.prank(alice);
        vm.expectRevert(DominoMarket.NothingToClaim.selector);
        market.refund();
    }


    /// A trader who piles into the least likely state (and it happens) pushes the maker's loss
    /// right up to the stated bound but never past it: the bound is tight, not vacuous.
    function test_worst_case_loss_is_tight_and_never_exceeded() public {
        uint64 rare = uint64(1) << 5; // node0 yes, node1 no, node2 yes: p = 0.4*0.3*0.3 = 0.036
        vm.startPrank(alice);
        uint256 cost;
        for (uint256 i; i < 4; ++i) cost += market.buy(rare, 10 * B, type(uint256).max);
        vm.stopPrank();
        _resolveAll(market, true, false, true);
        uint256 payout = market.totalShares(5);
        assertEq(payout, 40 * B);
        uint256 deposit = 500e6;
        uint256 creatorGets = market.creatorClaim();
        assertEq(creatorGets, deposit + cost - payout);
        uint256 loss = payout - cost; // maker's trading loss
        assertLe(loss, market.lossBound(), "never exceeds the bound");
        assertGe(loss * 100, market.lossBound() * 93, "and gets within 7% of it");
        vm.prank(alice);
        assertEq(market.redeem(), payout);
        vm.prank(creator);
        market.claimCreator();
        assertEq(usdc.balanceOf(address(market)), 0);
    }

    // ------------------------------------------------------------------ fuzz

    /// The maker never loses more than the deposit-covered bound, and the pool always covers
    /// every payout, whatever traders do and however the chain resolves.
    function testFuzz_solvency_and_bounded_loss(uint256 seed, uint8 outcome) public {
        DominoMarket m = _create(50);
        vm.prank(alice);
        usdc.approve(address(m), type(uint256).max);
        vm.prank(bob);
        usdc.approve(address(m), type(uint256).max);

        for (uint256 i; i < 12; ++i) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            address who = seed & 1 == 0 ? alice : bob;
            uint64 e = uint64(seed >> 8) & uint64(0xFF); // any subset of the 8 states
            if (e == 0) e = 1;
            uint256 amount = 1e6 + ((seed >> 80) % (60 * B));
            vm.prank(who);
            if ((seed >> 200) & 3 == 0) {
                try m.sell(e, amount, 0) {} catch {}
            } else {
                try m.buy(e, amount, type(uint256).max) {} catch {}
            }
        }

        bool a = outcome & 1 == 1;
        bool b_ = outcome & 2 == 2;
        bool c = outcome & 4 == 4;
        uint256 totalIn = usdc.balanceOf(address(m));
        _resolveAll(m, a, b_, c);

        uint8 fin = (a ? 1 : 0) | (b_ ? 2 : 0) | (c ? 4 : 0);
        uint256 payouts = m.totalShares(fin);
        uint256 fees = m.feeClaim();
        assertGe(totalIn, payouts + fees, "pool covers payouts and fees");
        uint256 deposit = 500e6;
        uint256 creatorGets = m.creatorClaim();
        // creator loss = deposit - creatorGets, bounded by lossBound
        if (creatorGets < deposit) assertLe(deposit - creatorGets, m.lossBound() + 20, "maker loss <= bound");

        // everyone can actually be paid
        vm.prank(alice);
        try m.redeem() {} catch {}
        vm.prank(bob);
        try m.redeem() {} catch {}
    }

    function testFuzz_cancel_is_always_solvent(uint256 seed) public {
        DominoMarket m = _create(0);
        vm.prank(alice);
        usdc.approve(address(m), type(uint256).max);
        vm.prank(bob);
        usdc.approve(address(m), type(uint256).max);
        for (uint256 i; i < 10; ++i) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            address who = seed & 1 == 0 ? alice : bob;
            uint64 e = uint64(seed >> 8) & uint64(0xFF);
            if (e == 0) e = 1;
            uint256 amount = 1e6 + ((seed >> 80) % (40 * B));
            vm.prank(who);
            if ((seed >> 200) & 3 == 0) {
                try m.sell(e, amount, 0) {} catch {}
            } else {
                try m.buy(e, amount, type(uint256).max) {} catch {}
            }
        }
        vm.prank(resolver);
        m.cancel();
        uint256 bal = usdc.balanceOf(address(m));
        uint256 refundsDue;
        for (uint256 j; j < 2; ++j) {
            address u = j == 0 ? alice : bob;
            int256 sp = m.spent(u);
            if (sp > 0) refundsDue += (uint256(sp) * m.refundScale()) / WAD;
        }
        assertLe(refundsDue + m.creatorClaim(), bal, "refunds plus creator claim fit in the pool");
        vm.prank(alice);
        try m.refund() {} catch {}
        vm.prank(bob);
        try m.refund() {} catch {}
    }

    // --------------------------------------------------------------- helpers

    function _resolveAll(DominoMarket m, bool n0, bool n1, bool n2) internal {
        vm.startPrank(resolver);
        m.resolveNode(0, n0);
        m.resolveNode(1, n1);
        m.resolveNode(2, n2);
        vm.stopPrank();
    }
}
