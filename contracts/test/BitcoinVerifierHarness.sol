// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../BitcoinVerifier.sol";

/// @notice Wrapper externo para exercitar a library BitcoinVerifier (internal) nos testes.
contract BitcoinVerifierHarness {
    function verifyAddressOwnership(BitcoinVerifier.AddressProof calldata proof)
        external
        pure
        returns (bool isValid, bytes20 keyHash160)
    {
        return BitcoinVerifier.verifyAddressOwnership(proof);
    }
}
