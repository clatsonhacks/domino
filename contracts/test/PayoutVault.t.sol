// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayoutVault, IERC20} from "../src/PayoutVault.sol";

contract MockUSDC {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        if (balanceOf[msg.sender] < amount) return false;
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract PayoutVaultTest is Test {
    MockUSDC usdc;
    PayoutVault vault;
    address account = makeAddr("bloxchainAccount");
    address agent = makeAddr("agent");
    address stranger = makeAddr("stranger");

    uint256 constant PER = 50e6; // 50 USDC
    uint256 constant EPOCH = 120e6; // 120 USDC per day
    string constant TOPIC = "0.0.5005";

    function setUp() public {
        usdc = new MockUSDC();
        vault = new PayoutVault(IERC20(address(usdc)), account, PER, EPOCH, 1 days);
        usdc.mint(address(vault), 1_000e6);
        vm.prank(account);
        vault.setPayee(agent, true);
    }

    function test_allowedPayout() public {
        vm.prank(account);
        vault.payout(agent, 10e6, TOPIC, 7);
        assertEq(usdc.balanceOf(agent), 10e6);
        assertTrue(vault.paid(vault.gradeId(TOPIC, 7)));
    }

    function test_rejectsUnregisteredPayee() public {
        vm.prank(account);
        vm.expectRevert(abi.encodeWithSelector(PayoutVault.NotPayee.selector, stranger));
        vault.payout(stranger, 10e6, TOPIC, 7);
    }

    function test_rejectsOverPayoutCap() public {
        vm.prank(account);
        vm.expectRevert(abi.encodeWithSelector(PayoutVault.OverPayoutCap.selector, PER + 1, PER));
        vault.payout(agent, PER + 1, TOPIC, 7);
    }

    function test_rejectsDoublePay() public {
        vm.startPrank(account);
        vault.payout(agent, 10e6, TOPIC, 7);
        bytes32 id = vault.gradeId(TOPIC, 7);
        vm.expectRevert(abi.encodeWithSelector(PayoutVault.AlreadyPaid.selector, id));
        vault.payout(agent, 10e6, TOPIC, 7);
        vm.stopPrank();
    }

    function test_epochCapAndReset() public {
        vm.startPrank(account);
        vault.payout(agent, 50e6, TOPIC, 1);
        vault.payout(agent, 50e6, TOPIC, 2);
        vm.expectRevert(abi.encodeWithSelector(PayoutVault.OverEpochCap.selector, 150e6, EPOCH));
        vault.payout(agent, 50e6, TOPIC, 3);
        vm.warp(block.timestamp + 1 days);
        vault.payout(agent, 50e6, TOPIC, 3);
        vm.stopPrank();
        assertEq(usdc.balanceOf(agent), 150e6);
    }

    function test_onlyOwnerCanPayOrConfigure() public {
        vm.startPrank(agent);
        vm.expectRevert(PayoutVault.NotOwner.selector);
        vault.payout(agent, 1e6, TOPIC, 1);
        vm.expectRevert(PayoutVault.NotOwner.selector);
        vault.setPayee(stranger, true);
        vm.expectRevert(PayoutVault.NotOwner.selector);
        vault.setCaps(type(uint256).max, type(uint256).max);
        vm.expectRevert(PayoutVault.NotOwner.selector);
        vault.sweep(1);
        vm.stopPrank();
    }

    function test_removedPayeeCannotBePaid() public {
        vm.startPrank(account);
        vault.setPayee(agent, false);
        vm.expectRevert(abi.encodeWithSelector(PayoutVault.NotPayee.selector, agent));
        vault.payout(agent, 1e6, TOPIC, 1);
        vm.stopPrank();
    }

    function test_rejectsZeroAmount() public {
        vm.prank(account);
        vm.expectRevert(PayoutVault.ZeroAmount.selector);
        vault.payout(agent, 0, TOPIC, 1);
    }

    function test_insufficientBalanceReverts() public {
        vm.startPrank(account);
        vault.setCaps(10_000e6, 10_000e6);
        vm.expectRevert(PayoutVault.TransferFailed.selector);
        vault.payout(agent, 2_000e6, TOPIC, 1);
        vm.stopPrank();
    }

    function testFuzz_neverExceedsEpochCap(uint96[5] memory amounts) public {
        vm.startPrank(account);
        uint256 total;
        for (uint64 i = 0; i < amounts.length; i++) {
            uint256 a = bound(amounts[i], 1, PER);
            if (total + a > EPOCH) {
                vm.expectRevert();
                vault.payout(agent, a, TOPIC, i);
            } else {
                vault.payout(agent, a, TOPIC, i);
                total += a;
            }
        }
        vm.stopPrank();
        assertLe(usdc.balanceOf(agent), EPOCH);
    }

    /// @dev Pins the gradeId encoding the TypeScript relayer uses (packages/treasury/src/vault.ts gradeIdOf).
    function test_gradeIdMatchesOffchainEncoding() public view {
        assertEq(
            vault.gradeId(TOPIC, 7),
            0xc4aad473fc3f35e8d1448516101829dd370ba1b5924d1026ed6727e4b0920f80
        );
    }

    /// @dev The Account (owner) can return funds; nobody else can.
    function test_sweepReturnsToOwner() public {
        vm.prank(account);
        vault.sweep(100e6);
        assertEq(usdc.balanceOf(account), 100e6);
    }
}
