// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {BatchExecutorV2} from "../src/BatchExecutorV2.sol";

/// @notice Deploys BatchExecutorV2, the EIP-7702 delegate that also receives native CELO,
///         ERC-721/1155 safe transfers and answers ERC-1271. Reads the deploy key from
///         BATCH_EXECUTOR_DEPLOYER_PK (same key as the BatchExecutor deploy).
///
/// Usage (Celo mainnet, only after the Auditor's review, the Tester's fork run and the
/// owner's go):
///   cd contracts
///   export BATCH_EXECUTOR_DEPLOYER_PK=0x...
///   forge script script/DeployBatchExecutorV2.s.sol --rpc-url celo --broadcast \
///     --verify --etherscan-api-key "$CELOSCAN_API_KEY"
///
/// Dry run against a fork (no broadcast): drop --broadcast and --verify.
contract DeployBatchExecutorV2 is Script {
    function run() external returns (address deployed) {
        uint256 pk = vm.envUint("BATCH_EXECUTOR_DEPLOYER_PK");
        address deployer = vm.addr(pk);
        console2.log("Deployer:", deployer);
        console2.log("Deployer balance (wei):", deployer.balance);

        vm.startBroadcast(pk);
        BatchExecutorV2 exec = new BatchExecutorV2();
        vm.stopBroadcast();

        deployed = address(exec);
        console2.log("BatchExecutorV2 deployed at:", deployed);
        console2.log("Chain id:", block.chainid);
    }
}
