// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard} from "openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "openzeppelin-contracts/contracts/utils/cryptography/ECDSA.sol";
import {IERC1271} from "openzeppelin-contracts/contracts/interfaces/IERC1271.sol";
import {IERC165} from "openzeppelin-contracts/contracts/utils/introspection/IERC165.sol";
import {IERC721Receiver} from "openzeppelin-contracts/contracts/token/ERC721/IERC721Receiver.sol";
import {IERC1155Receiver} from "openzeppelin-contracts/contracts/token/ERC1155/IERC1155Receiver.sol";

/// @title BatchExecutorV2 - EIP-7702 delegate for TuCOP wallets
/// @notice Same `execute` as BatchExecutor (0xaE6a87E88b55644Eda54C3AA55B11944eE5E1DFe).
///         A delegated account must still behave like a normal wallet for money coming in:
///         BatchExecutor had no receive hooks, so native CELO and safeTransfer NFTs bounced.
/// @dev No admin, no upgrade, no storage of its own. The only storage slot touched is the
///      ReentrancyGuard status (same OpenZeppelin v5.0.2 layout as BatchExecutor), so an
///      account can move between the two delegates without a storage clash.
contract BatchExecutorV2 is ReentrancyGuard, IERC1271, IERC721Receiver, IERC1155Receiver {
    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    error CallFailed(uint256 index, bytes reason);
    error EmptyBatch();
    error OnlySelfDelegated();
    error UnknownCall();

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelfDelegated();
        _;
    }

    function execute(Call[] calldata calls) external payable nonReentrant onlySelf {
        uint256 len = calls.length;
        if (len == 0) revert EmptyBatch();
        for (uint256 i = 0; i < len; ++i) {
            (bool ok, bytes memory ret) = calls[i].target.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert CallFailed(i, ret);
        }
    }

    receive() external payable {}

    // Accepts value sent with unknown calldata and does nothing else. Without value an unknown
    // call reverts, so callers never read an empty success as an answer.
    fallback() external payable {
        if (msg.value == 0) revert UnknownCall();
    }

    /// @dev Only the account's own key can sign for it: a signature is valid when it recovers
    ///      to address(this), which under EIP-7702 is the delegated EOA. Malleable s values and
    ///      bad v values are rejected by ECDSA.tryRecover.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(hash, signature);
        if (err == ECDSA.RecoverError.NoError && signer == address(this)) {
            return IERC1271.isValidSignature.selector;
        }
        return 0xffffffff;
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return IERC1155Receiver.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return IERC1155Receiver.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == type(IERC165).interfaceId || interfaceId == type(IERC721Receiver).interfaceId
            || interfaceId == type(IERC1155Receiver).interfaceId || interfaceId == type(IERC1271).interfaceId;
    }
}
