// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title BitcoinSignature
 * @notice Verificacao REAL de assinatura "Bitcoin Signed Message" e derivacao de hash160.
 * @dev Usa o hashing real do Bitcoin (double-SHA256) e os precompiles SHA256/RIPEMD160.
 *      A assinatura e o formato compacto de 65 bytes (header || r || s); o header e ignorado
 *      (o pubkey explicito determina o match). A posse e provada vinculando a assinatura ao
 *      pubkey E o hash160 do pubkey ao endereco (no BitcoinVerifier).
 */
library BitcoinSignature {
    /**
     * @dev Hash da mensagem no padrao Bitcoin: dSHA256(prefix || varint(len) || message).
     */
    function bitcoinMessageHash(string memory message) internal pure returns (bytes32) {
        bytes memory prefix = "\x18Bitcoin Signed Message:\n";
        bytes memory mb = bytes(message);
        bytes memory full = abi.encodePacked(prefix, _encodeVarInt(mb.length), mb);
        return sha256(abi.encodePacked(sha256(full)));
    }

    /**
     * @dev Verifica que a assinatura (65 bytes: header||r||s) foi feita pela chave (pubX,pubY).
     *      Tenta v=27 e v=28 (cobre recovery id 0/1; o pubkey explicito decide o match).
     */
    function verifySig(
        bytes32 msgHash,
        bytes memory signature,
        bytes32 pubX,
        bytes32 pubY
    ) internal pure returns (bool) {
        if (signature.length != 65) return false;
        bytes32 r;
        bytes32 s;
        assembly ("memory-safe") {
            r := mload(add(signature, 0x21)) // pula length(0x20) + header(1)
            s := mload(add(signature, 0x41))
        }
        // EIP-2: rejeita assinaturas high-s (maleabilidade), igual a politica do OZ ECDSA.
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return false;
        address expected = address(uint160(uint256(keccak256(abi.encodePacked(pubX, pubY)))));
        if (expected == address(0)) return false;
        if (ecrecover(msgHash, 27, r, s) == expected) return true;
        if (ecrecover(msgHash, 28, r, s) == expected) return true;
        return false;
    }

    /**
     * @dev hash160 generico = RIPEMD160(SHA256(data)). Usado para chaves e redeem scripts.
     */
    function hash160(bytes memory data) internal pure returns (bytes20) {
        return ripemd160(abi.encodePacked(sha256(data)));
    }

    /**
     * @dev hash160 da chave publica comprimida (SEC1: 0x02 se Y par, 0x03 se impar).
     */
    function hash160OfPubkey(bytes32 pubX, bytes32 pubY) internal pure returns (bytes20) {
        bytes1 prefix = (uint256(pubY) & 1 == 0) ? bytes1(0x02) : bytes1(0x03);
        return hash160(abi.encodePacked(prefix, pubX));
    }

    /**
     * @dev hash160 da chave publica nao comprimida (SEC1: 0x04 || X || Y).
     *      Necessario para P2PKH legados criados antes da padronizacao ampla de chaves comprimidas.
     */
    function hash160OfUncompressedPubkey(bytes32 pubX, bytes32 pubY) internal pure returns (bytes20) {
        return hash160(abi.encodePacked(bytes1(0x04), pubX, pubY));
    }

    function _encodeVarInt(uint256 value) private pure returns (bytes memory encoded) {
        if (value < 0xFD) {
            encoded = new bytes(1);
            encoded[0] = bytes1(uint8(value));
        } else if (value <= 0xFFFF) {
            encoded = new bytes(3);
            encoded[0] = 0xFD;
            encoded[1] = bytes1(uint8(value & 0xFF));
            encoded[2] = bytes1(uint8((value >> 8) & 0xFF));
        } else if (value <= 0xFFFFFFFF) {
            encoded = new bytes(5);
            encoded[0] = 0xFE;
            for (uint256 i = 0; i < 4; i++) {
                encoded[i + 1] = bytes1(uint8((value >> (i * 8)) & 0xFF));
            }
        } else {
            encoded = new bytes(9);
            encoded[0] = 0xFF;
            for (uint256 i = 0; i < 8; i++) {
                encoded[i + 1] = bytes1(uint8((value >> (i * 8)) & 0xFF));
            }
        }
    }
}
