// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DominoMarket, DominoMarketFactory} from "../src/DominoMarket.sol";

/// An HTS fungible token as Hedera exposes it to the EVM (HIP-218 ERC-20 facade + HIP-719
/// `associate()`): transfers to an account that is not associated fail, like
/// TOKEN_NOT_ASSOCIATED_TO_ACCOUNT on Hedera.
contract MockHtsUSDC {
    uint8 public decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public associated;

    function mint(address to, uint256 amount) external {
        associated[to] = true;
        balanceOf[to] += amount;
    }

    function associate() external returns (int64) {
        if (associated[msg.sender]) return 194; // TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT
        associated[msg.sender] = true;
        return 22; // SUCCESS
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        return _move(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        return _move(from, to, amount);
    }

    function _move(address from, address to, uint256 amount) internal returns (bool) {
        require(associated[to], "TOKEN_NOT_ASSOCIATED_TO_ACCOUNT");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract DominoMarketHtsTest is Test {
    MockHtsUSDC usdc;
    DominoMarketFactory factory;
    DominoMarket market;

    address creator = address(0xC0);
    address resolver = address(0xE5);
    address feeTo = address(0xFE);
    address alice = address(0xA1);
    address bob = address(0xB0);

    uint256 constant USDC = 1e6;

    function _opening() internal pure returns (uint256[] memory p) {
        p = new uint256[](4);
        p[0] = 0.3e18;
        p[1] = 0.2e18;
        p[2] = 0.1e18;
        p[3] = 0.4e18;
    }

    function _params(uint256 deposit) internal view returns (DominoMarketFactory.CreateParams memory) {
        return DominoMarketFactory.CreateParams({resolver: resolver, feeRecipient: feeTo, nodeCount: 2, feeBps: 100, b: 5 * USDC, deposit: deposit, chainId: "usdc", specHash: bytes32(0), openingProbs: _opening()});
    }

    function setUp() public {
        usdc = new MockHtsUSDC();
        factory = new DominoMarketFactory(address(usdc));
        usdc.mint(creator, 100 * USDC);
        usdc.mint(alice, 100 * USDC);
        usdc.mint(bob, 100 * USDC);
        usdc.mint(feeTo, 0); // the fee recipient must hold (be associated with) USDC, as on Hedera
        vm.startPrank(creator);
        usdc.approve(address(factory), type(uint256).max);
        market = DominoMarket(factory.create(_params(20 * USDC)));
        vm.stopPrank();
    }

    function test_new_market_associates_itself_and_holds_the_deposit() public view {
        assertTrue(usdc.associated(address(market)), "factory associated the market with the token");
        assertFalse(market.isNative());
        assertEq(uint256(market.status()), uint256(DominoMarket.Status.Open));
        assertEq(usdc.balanceOf(address(market)), 20 * USDC);
    }

    function test_associate_again_is_harmless() public {
        assertTrue(market.associateCollateral(), "already associated still counts as associated");
    }

    function test_hbar_is_refused_on_a_usdc_market() public {
        vm.deal(creator, 1 ether);
        vm.prank(creator);
        vm.expectRevert(DominoMarketFactory.TransferFailed.selector);
        factory.create{value: 1}(_params(20 * USDC));
        uint64 rootYes = market.nodeEvent(0, true);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(DominoMarket.TransferFailed.selector);
        market.buy{value: 1}(rootYes, 1 * USDC, 2 * USDC);
    }

    function test_trade_and_settle_in_usdc_leaves_nothing_stuck() public {
        uint64 rootYes = market.nodeEvent(0, true);
        uint64 rootNo = market.nodeEvent(0, false);
        vm.startPrank(alice);
        usdc.approve(address(market), type(uint256).max);
        market.buy(rootYes, 10 * USDC, 20 * USDC);
        uint256 got = market.sell(rootYes, 2 * USDC, 0);
        vm.stopPrank();
        assertGt(got, 0);
        vm.startPrank(bob);
        usdc.approve(address(market), type(uint256).max);
        market.buy(rootNo, 5 * USDC, 20 * USDC);
        vm.stopPrank();
        vm.startPrank(resolver);
        market.resolveNode(0, true);
        market.resolveNode(1, false);
        vm.stopPrank();
        uint256 before = usdc.balanceOf(alice);
        vm.prank(alice);
        market.redeem();
        assertEq(usdc.balanceOf(alice) - before, 8 * USDC, "1 share pays 1 USDC");
        market.claimFees();
        market.claimCreator();
        assertEq(usdc.balanceOf(address(market)), 0, "everything paid out");
    }
}
