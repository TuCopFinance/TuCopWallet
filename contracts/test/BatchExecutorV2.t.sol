// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {ERC721} from "openzeppelin-contracts/contracts/token/ERC721/ERC721.sol";
import {ERC1155} from "openzeppelin-contracts/contracts/token/ERC1155/ERC1155.sol";
import {IERC1271} from "openzeppelin-contracts/contracts/interfaces/IERC1271.sol";
import {IERC165} from "openzeppelin-contracts/contracts/utils/introspection/IERC165.sol";
import {IERC721Receiver} from "openzeppelin-contracts/contracts/token/ERC721/IERC721Receiver.sol";
import {IERC1155Receiver} from "openzeppelin-contracts/contracts/token/ERC1155/IERC1155Receiver.sol";
import {BatchExecutor} from "../src/BatchExecutor.sol";
import {BatchExecutorV2} from "../src/BatchExecutorV2.sol";

contract Recorder {
    uint256[] public records;

    function record(uint256 v) external payable {
        records.push(v);
    }

    function count() external view returns (uint256) {
        return records.length;
    }

    function fail() external pure {
        revert("nope");
    }
}

contract SlotProbe {
    Vm constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 public seen;

    function look() external {
        seen = uint256(VM.load(msg.sender, bytes32(0)));
    }
}

contract Nft is ERC721("N", "N") {
    function mint(address to, uint256 id) external {
        _mint(to, id);
    }
}

contract Multi is ERC1155("") {
    function mint(address to, uint256 id, uint256 amount) external {
        _mint(to, id, amount, "");
    }
}

contract Sender {
    function viaTransfer(address payable to) external payable {
        to.transfer(msg.value);
    }

    function viaSend(address payable to) external payable returns (bool) {
        return to.send(msg.value);
    }

    function viaCall(address to, bytes calldata data) external payable {
        (bool ok,) = to.call{value: msg.value}(data);
        require(ok, "call failed");
    }
}

contract BatchExecutorV2Test is Test {
    BatchExecutorV2 impl;
    Recorder rec;
    uint256 constant PK = 0xA11CE;
    address payable wallet;

    function setUp() public {
        impl = new BatchExecutorV2();
        rec = new Recorder();
        wallet = payable(vm.addr(PK));
        delegate(address(impl));
    }

    function delegate(address to) internal {
        vm.etch(wallet, abi.encodePacked(hex"ef0100", to));
    }

    function v2() internal view returns (BatchExecutorV2) {
        return BatchExecutorV2(wallet);
    }

    function oneCall(address target, uint256 value, bytes memory data)
        internal
        pure
        returns (BatchExecutorV2.Call[] memory calls)
    {
        calls = new BatchExecutorV2.Call[](1);
        calls[0] = BatchExecutorV2.Call({target: target, value: value, data: data});
    }

    // execute: unchanged behaviour

    function test_execute_runsBatchAsSelf() public {
        BatchExecutorV2.Call[] memory calls = new BatchExecutorV2.Call[](3);
        for (uint256 i = 0; i < 3; i++) {
            calls[i] = BatchExecutorV2.Call(address(rec), 0, abi.encodeCall(Recorder.record, (i)));
        }
        vm.prank(wallet);
        v2().execute(calls);
        assertEq(rec.count(), 3);
    }

    function testFuzz_execute_rejectsAnyOtherCaller(address caller) public {
        vm.assume(caller != wallet);
        vm.prank(caller);
        vm.expectRevert(BatchExecutorV2.OnlySelfDelegated.selector);
        v2().execute(oneCall(address(rec), 0, abi.encodeCall(Recorder.record, (1))));
    }

    function test_execute_rejectsEmptyBatch() public {
        vm.prank(wallet);
        vm.expectRevert(BatchExecutorV2.EmptyBatch.selector);
        v2().execute(new BatchExecutorV2.Call[](0));
    }

    function test_execute_revertsWholeBatchOnFailure() public {
        BatchExecutorV2.Call[] memory calls = new BatchExecutorV2.Call[](2);
        calls[0] = BatchExecutorV2.Call(address(rec), 0, abi.encodeCall(Recorder.record, (1)));
        calls[1] = BatchExecutorV2.Call(address(rec), 0, abi.encodeCall(Recorder.fail, ()));
        vm.prank(wallet);
        vm.expectRevert();
        v2().execute(calls);
        assertEq(rec.count(), 0);
    }

    function test_execute_blocksReentry() public {
        BatchExecutorV2.Call[] memory inner = oneCall(address(rec), 0, abi.encodeCall(Recorder.record, (1)));
        BatchExecutorV2.Call[] memory outer = oneCall(wallet, 0, abi.encodeCall(BatchExecutorV2.execute, (inner)));
        vm.prank(wallet);
        vm.expectRevert();
        v2().execute(outer);
        assertEq(rec.count(), 0);
    }

    function test_execute_forwardsValue() public {
        vm.deal(wallet, 1 ether);
        vm.prank(wallet);
        v2().execute(oneCall(address(rec), 0.4 ether, abi.encodeCall(Recorder.record, (7))));
        assertEq(address(rec).balance, 0.4 ether);
        assertEq(wallet.balance, 0.6 ether);
    }

    function test_redelegationFromV1KeepsExecuteWorking() public {
        BatchExecutor v1 = new BatchExecutor();
        delegate(address(v1));
        BatchExecutor.Call[] memory calls = new BatchExecutor.Call[](1);
        calls[0] = BatchExecutor.Call(address(rec), 0, abi.encodeCall(Recorder.record, (1)));
        vm.prank(wallet);
        BatchExecutor(wallet).execute(calls);

        delegate(address(impl));
        vm.prank(wallet);
        v2().execute(oneCall(address(rec), 0, abi.encodeCall(Recorder.record, (2))));
        vm.prank(wallet);
        v2().execute(oneCall(address(rec), 0, abi.encodeCall(Recorder.record, (3))));
        assertEq(rec.count(), 3);
    }

    // receiving native CELO

    function test_receive_plainTransfer() public {
        address from = makeAddr("from");
        vm.deal(from, 1 ether);
        vm.prank(from);
        (bool ok,) = wallet.call{value: 0.01 ether}("");
        assertTrue(ok);
        assertEq(wallet.balance, 0.01 ether);
    }

    function test_receive_withUnknownCalldata() public {
        Sender s = new Sender();
        s.viaCall{value: 0.01 ether}(wallet, hex"deadbeef");
        assertEq(wallet.balance, 0.01 ether);
    }

    function test_receive_transferAndSendWith2300Gas() public {
        Sender s = new Sender();
        s.viaTransfer{value: 0.01 ether}(wallet);
        assertTrue(s.viaSend{value: 0.01 ether}(wallet));
        assertEq(wallet.balance, 0.02 ether);
    }

    function test_fallback_revertsUnknownCallWithoutValue() public {
        (bool ok, bytes memory ret) = wallet.call(abi.encodeWithSignature("owner()"));
        assertFalse(ok);
        assertEq(bytes4(ret), BatchExecutorV2.UnknownCall.selector);
    }

    // storage: ReentrancyGuard status is the only slot used, slot 0, as in BatchExecutor

    function test_storage_statusLivesInSlotZero() public {
        SlotProbe probe = new SlotProbe();
        assertEq(uint256(vm.load(wallet, bytes32(0))), 0);
        vm.prank(wallet);
        v2().execute(oneCall(address(probe), 0, abi.encodeCall(SlotProbe.look, ())));
        assertEq(probe.seen(), 2, "ENTERED during execute");
        assertEq(uint256(vm.load(wallet, bytes32(0))), 1, "NOT_ENTERED after execute");
        assertEq(uint256(vm.load(wallet, bytes32(uint256(1)))), 0, "nothing else written");
    }

    function test_storage_sameSlotAsV1() public {
        SlotProbe probe = new SlotProbe();
        BatchExecutor v1 = new BatchExecutor();
        delegate(address(v1));
        BatchExecutor.Call[] memory calls = new BatchExecutor.Call[](1);
        calls[0] = BatchExecutor.Call(address(probe), 0, abi.encodeCall(SlotProbe.look, ()));
        vm.prank(wallet);
        BatchExecutor(wallet).execute(calls);
        assertEq(probe.seen(), 2, "V1 marks ENTERED in slot 0 too");
    }

    // receiving NFTs

    function test_receive_erc721SafeTransfer() public {
        Nft nft = new Nft();
        address from = makeAddr("nftFrom");
        nft.mint(from, 1);
        vm.prank(from);
        nft.safeTransferFrom(from, wallet, 1);
        assertEq(nft.ownerOf(1), wallet);
    }

    function test_receive_erc1155SafeTransferAndBatch() public {
        Multi m = new Multi();
        address from = makeAddr("multiFrom");
        m.mint(from, 1, 5);
        m.mint(from, 2, 5);
        vm.startPrank(from);
        m.safeTransferFrom(from, wallet, 1, 2, "");
        uint256[] memory ids = new uint256[](2);
        uint256[] memory amounts = new uint256[](2);
        ids[0] = 1;
        ids[1] = 2;
        amounts[0] = 3;
        amounts[1] = 5;
        m.safeBatchTransferFrom(from, wallet, ids, amounts, "");
        vm.stopPrank();
        assertEq(m.balanceOf(wallet, 1), 5);
        assertEq(m.balanceOf(wallet, 2), 5);
    }

    function test_supportsInterface() public view {
        assertTrue(v2().supportsInterface(type(IERC165).interfaceId));
        assertTrue(v2().supportsInterface(type(IERC721Receiver).interfaceId));
        assertTrue(v2().supportsInterface(type(IERC1155Receiver).interfaceId));
        assertTrue(v2().supportsInterface(type(IERC1271).interfaceId));
        assertFalse(v2().supportsInterface(0xffffffff));
        assertFalse(v2().supportsInterface(0x12345678));
    }

    // ERC-1271

    function sign(uint256 pk, bytes32 hash) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, hash);
        return abi.encodePacked(r, s, v);
    }

    function test_1271_acceptsTheWalletsOwnSignature() public view {
        bytes32 hash = keccak256("order");
        assertEq(v2().isValidSignature(hash, sign(PK, hash)), IERC1271.isValidSignature.selector);
    }

    function testFuzz_1271_rejectsAnyOtherKey(uint256 otherPk, bytes32 hash) public view {
        otherPk = bound(otherPk, 1, 115792089237316195423570985008687907852837564279074904382605163141518161494336);
        vm.assume(otherPk != PK);
        assertEq(v2().isValidSignature(hash, sign(otherPk, hash)), bytes4(0xffffffff));
    }

    function test_1271_rejectsSignatureForAnotherHash() public view {
        bytes memory sig = sign(PK, keccak256("a"));
        assertEq(v2().isValidSignature(keccak256("b"), sig), bytes4(0xffffffff));
    }

    function test_1271_rejectsMalleableS() public view {
        bytes32 hash = keccak256("order");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, hash);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 highS = bytes32(n - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        assertEq(v2().isValidSignature(hash, abi.encodePacked(r, highS, flippedV)), bytes4(0xffffffff));
    }

    function test_1271_rejectsMalformedSignatures() public view {
        bytes32 hash = keccak256("order");
        bytes memory good = sign(PK, hash);
        assertEq(v2().isValidSignature(hash, ""), bytes4(0xffffffff));
        assertEq(v2().isValidSignature(hash, new bytes(64)), bytes4(0xffffffff));
        assertEq(v2().isValidSignature(hash, new bytes(65)), bytes4(0xffffffff));
        bytes memory badV = good;
        badV[64] = bytes1(uint8(29));
        assertEq(v2().isValidSignature(hash, badV), bytes4(0xffffffff));
    }

    function test_1271_onTheImplementationItselfNeverMatchesAWallet() public view {
        bytes32 hash = keccak256("order");
        assertEq(impl.isValidSignature(hash, sign(PK, hash)), bytes4(0xffffffff));
    }
}
