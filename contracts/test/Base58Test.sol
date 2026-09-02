// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../libraries/Base58.sol";
import "../libraries/BitcoinAddress.sol";

/// @notice Wrapper para expor funcoes internas de Base58/BitcoinAddress em testes.
contract Base58Test {
    function decodeCheck(string calldata a) external pure returns (bool, uint8, bytes20) {
        return Base58.decodeCheck(a);
    }

    function ownsKey(string calldata a, bytes20 keyHash) external pure returns (bool) {
        return BitcoinAddress.ownsKey(a, keyHash, keyHash);
    }

    function isSupported(string calldata a) external pure returns (bool) {
        return BitcoinAddress.isSupported(a);
    }
}
