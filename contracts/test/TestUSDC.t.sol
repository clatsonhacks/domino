// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TestUSDC} from "../src/TestUSDC.sol";

contract TestUSDCTest is Test {
    TestUSDC t = new TestUSDC();
    address a = address(0xA);

    function test_faucet_gives_1000_once_a_day() public {
        vm.prank(a);
        t.faucet();
        assertEq(t.balanceOf(a), 1_000e6);
        vm.prank(a);
        vm.expectRevert();
        t.faucet();
        vm.warp(block.timestamp + 1 days);
        vm.prank(a);
        t.faucet();
        assertEq(t.balanceOf(a), 2_000e6);
    }

    function test_transfer_and_allowance() public {
        vm.prank(a);
        t.faucet();
        vm.prank(a);
        t.approve(address(this), 300e6);
        t.transferFrom(a, address(0xB), 300e6);
        assertEq(t.balanceOf(address(0xB)), 300e6);
        vm.expectRevert();
        t.transferFrom(a, address(0xB), 1);
    }
}
