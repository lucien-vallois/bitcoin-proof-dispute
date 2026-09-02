// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../libraries/Bech32.sol";

/**
 * @notice Wrapper para testar a biblioteca Bech32.
 */
contract Bech32Test {
    function decode(string calldata addr) external pure returns (bool ok, bytes20 program) {
        return Bech32.decodeP2WPKH(addr);
    }
}
