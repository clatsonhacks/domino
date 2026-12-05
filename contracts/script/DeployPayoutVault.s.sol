// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PayoutVault, IERC20} from "../src/PayoutVault.sol";

/// @notice Deploys PayoutVault owned by the Bloxchain governed Account.
/// @dev The TypeScript bootstrap (`pnpm --filter @domino/treasury start bootstrap`) deploys the same
///      artifact with viem; this script is the Foundry alternative:
///
///   BLOX_ACCOUNT_ADDRESS=0x... USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e \
///   forge script script/DeployPayoutVault.s.sol --rpc-url $BASE_SEPOLIA_RPC_URL \
///     --private-key $SETTLER_PRIVATE_KEY --broadcast
///
/// The deployer only pays gas. It holds no rights over the vault: `owner` is immutable and set to the Account.
contract DeployPayoutVault is Script {
    function run() external returns (PayoutVault vault) {
        address account = vm.envAddress("BLOX_ACCOUNT_ADDRESS");
        address usdc = vm.envOr("USDC_ADDRESS", address(0x036CbD53842c5426634e7929541eC2318f3dCF7e));
        uint256 perPayoutCap = vm.envOr("PER_PAYOUT_CAP_UNITS", uint256(50e6));
        uint256 epochCap = vm.envOr("EPOCH_CAP_UNITS", uint256(200e6));
        uint256 epochLengthSec = vm.envOr("EPOCH_LENGTH_SEC", uint256(1 days));
        require(epochLengthSec > 0 && epochLengthSec <= type(uint64).max, "EPOCH_LENGTH_SEC");
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 epochLength = uint64(epochLengthSec);
        require(account.code.length > 0, "BLOX_ACCOUNT_ADDRESS has no code");

        vm.startBroadcast();
        vault = new PayoutVault(IERC20(usdc), account, perPayoutCap, epochCap, epochLength);
        vm.stopBroadcast();

        console2.log("PayoutVault", address(vault));
        console2.log("owner (Bloxchain Account)", account);
    }
}
