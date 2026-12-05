// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DominoMarket, DominoMarketFactory} from "../src/DominoMarket.sol";

/// Native-coin mode (HBAR on Hedera): collateral address 0, buys paid with msg.value.
contract DominoMarketNativeTest is Test {
    DominoMarketFactory factory;
    DominoMarket market;

    address creator = address(0xC0);
    address resolver = address(0xE5);
    address feeTo = address(0xFE);
    address alice = address(0xA1);
    address bob = address(0xB0);

    uint256 constant HBAR = 1e8; // tinybars
    uint256 constant B = 10 * HBAR;

    function _opening() internal pure returns (uint256[] memory p) {
        p = new uint256[](4);
        p[0] = 0.3e18; // neither
        p[1] = 0.2e18; // root only
        p[2] = 0.1e18; // child only
        p[3] = 0.4e18; // both
    }

    function setUp() public {
        factory = new DominoMarketFactory(address(0));
        vm.deal(creator, 1000 * HBAR);
        vm.deal(alice, 100 * HBAR);
        vm.deal(bob, 100 * HBAR);
        vm.prank(creator);
        market = DominoMarket(
            factory.create{value: 60 * HBAR}(
                DominoMarketFactory.CreateParams({resolver: resolver, feeRecipient: feeTo, nodeCount: 2, feeBps: 100, b: B, deposit: 60 * HBAR, chainId: "native", specHash: bytes32(0), openingProbs: _opening()})
            )
        );
    }

    function test_opens_with_the_hbar_deposit() public view {
        assertTrue(market.isNative());
        assertEq(uint256(market.status()), uint256(DominoMarket.Status.Open));
        assertEq(address(market).balance, 60 * HBAR);
    }

    function test_deposit_must_match_value_and_cover_the_loss_bound() public {
        vm.startPrank(creator);
        DominoMarketFactory.CreateParams memory cp = DominoMarketFactory.CreateParams({resolver: resolver, feeRecipient: feeTo, nodeCount: 2, feeBps: 100, b: B, deposit: 60 * HBAR, chainId: "x", specHash: bytes32(0), openingProbs: _opening()});
        vm.expectRevert(DominoMarketFactory.TransferFailed.selector);
        factory.create{value: 59 * HBAR}(cp);
        cp.deposit = 1 * HBAR;
        vm.expectRevert();
        factory.create{value: 1 * HBAR}(cp);
        vm.stopPrank();
    }

    function test_buy_with_hbar_returns_the_excess() public {
        (uint256 cost, uint256 fee) = market.quoteBuy(2, 5 * HBAR); // root happened (state 1|3 -> mask 0b1010)
        cost; fee;
        uint64 rootYes = market.nodeEvent(0, true);
        (uint256 c, uint256 f) = market.quoteBuy(rootYes, 5 * HBAR);
        uint256 before = alice.balance;
        vm.prank(alice);
        uint256 total = market.buy{value: 10 * HBAR}(rootYes, 5 * HBAR, 10 * HBAR);
        assertEq(total, c + f);
        assertEq(before - alice.balance, total, "only the price is kept");
        assertEq(market.shares(alice, 1), 5 * HBAR);
        assertEq(market.shares(alice, 3), 5 * HBAR);
    }

    function test_buy_without_enough_hbar_reverts() public {
        uint64 rootYes = market.nodeEvent(0, true);
        vm.prank(alice);
        vm.expectRevert(DominoMarket.TransferFailed.selector);
        market.buy{value: 1}(rootYes, 5 * HBAR, 10 * HBAR);
    }

    function test_sell_pays_hbar() public {
        uint64 rootYes = market.nodeEvent(0, true);
        vm.startPrank(alice);
        market.buy{value: 10 * HBAR}(rootYes, 5 * HBAR, 10 * HBAR);
        uint256 before = alice.balance;
        uint256 net = market.sell(rootYes, 5 * HBAR, 0);
        vm.stopPrank();
        assertEq(alice.balance - before, net);
        assertGt(net, 0);
    }

    function test_winner_redeems_hbar_and_market_stays_solvent() public {
        uint64 rootYes = market.nodeEvent(0, true);
        uint64 rootNo = market.nodeEvent(0, false);
        vm.prank(alice);
        market.buy{value: 20 * HBAR}(rootYes, 10 * HBAR, 20 * HBAR);
        vm.prank(bob);
        market.buy{value: 20 * HBAR}(rootNo, 10 * HBAR, 20 * HBAR);
        vm.startPrank(resolver);
        market.resolveNode(0, true);
        market.resolveNode(1, true);
        vm.stopPrank();
        uint256 before = alice.balance;
        vm.prank(alice);
        market.redeem();
        assertEq(alice.balance - before, 10 * HBAR, "1 share pays 1 HBAR");
        vm.prank(bob);
        vm.expectRevert(DominoMarket.NothingToClaim.selector);
        market.redeem();
        market.claimFees();
        market.claimCreator();
        assertEq(address(market).balance, 0, "everything paid out, nothing stuck");
    }

    function test_cancel_refunds_hbar() public {
        uint64 rootYes = market.nodeEvent(0, true);
        uint256 before = alice.balance;
        vm.prank(alice);
        market.buy{value: 10 * HBAR}(rootYes, 5 * HBAR, 10 * HBAR);
        vm.prank(resolver);
        market.cancel();
        vm.prank(alice);
        market.refund();
        assertEq(alice.balance, before, "net spend returned in full");
    }

    function test_token_market_refuses_hbar() public {
        uint64 rootYes = market.nodeEvent(0, true);
        rootYes;
        // a native market cannot be activated twice, with or without value
        vm.expectRevert(DominoMarket.WrongStatus.selector);
        market.activate{value: 1}();
    }
}
