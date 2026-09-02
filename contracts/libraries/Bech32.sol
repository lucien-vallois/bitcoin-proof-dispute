// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title Bech32
 * @notice Decodificador bech32 para enderecos Bitcoin P2WPKH (SegWit v0, "bc1q...").
 * @dev Implementa o checksum bech32 (BIP173). Aceita apenas minusculas, hrp "bc",
 *      witness version 0 e programa de 20 bytes (P2WPKH). Validado contra o vetor do BIP173.
 */
library Bech32 {
    bytes internal constant CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

    /**
     * @dev Decodifica um endereco P2WPKH e retorna o hash160 (witness program).
     * @return ok true se o endereco for um P2WPKH valido (hrp bc, v0, 20 bytes, checksum ok)
     * @return program hash160 de 20 bytes
     */
    function decodeP2WPKH(string memory addr) internal pure returns (bool ok, bytes20 program) {
        bytes memory s = bytes(addr);
        if (s.length < 8 || s.length > 90) return (false, bytes20(0));

        // Separador '1' (ultimo). hrp = "bc" => separador na posicao 2.
        if (s[0] != "b" || s[1] != "c" || s[2] != "1") return (false, bytes20(0));
        uint256 sep = 2;

        uint256 dataLen = s.length - sep - 1;
        // P2WPKH: 1 (witver) + 32 (programa 5-bit) + 6 (checksum) = 39
        if (dataLen != 39) return (false, bytes20(0));

        uint8[] memory values = new uint8[](dataLen);
        for (uint256 i = 0; i < dataLen; i++) {
            int256 v = _charValue(s[sep + 1 + i]);
            if (v < 0) return (false, bytes20(0));
            values[i] = uint8(uint256(v));
        }

        if (!_verifyChecksum(values)) return (false, bytes20(0));
        if (values[0] != 0) return (false, bytes20(0)); // witness version deve ser 0

        // Converte os 32 grupos de 5 bits (apos o witver) em 20 bytes.
        bytes memory prog = _convertBits5to8(values, 1, 32);
        bytes20 h;
        assembly ("memory-safe") {
            h := mload(add(prog, 0x20))
        }
        return (true, h);
    }

    function _charValue(bytes1 c) private pure returns (int256) {
        for (uint256 i = 0; i < 32; i++) {
            if (CHARSET[i] == c) return int256(i);
        }
        return -1;
    }

    // hrp "bc": hrp_expand = [b>>5, c>>5, 0, b&31, c&31] = [3, 3, 0, 2, 3]
    function _verifyChecksum(uint8[] memory data) private pure returns (bool) {
        uint256 total = 5 + data.length;
        uint8[] memory values = new uint8[](total);
        values[0] = 3;
        values[1] = 3;
        values[2] = 0;
        values[3] = 2;
        values[4] = 3;
        for (uint256 i = 0; i < data.length; i++) {
            values[5 + i] = data[i];
        }
        return _polymod(values) == 1;
    }

    function _polymod(uint8[] memory values) private pure returns (uint256) {
        uint32[5] memory gen = [
            uint32(0x3b6a57b2),
            0x26508e6d,
            0x1ea119fa,
            0x3d4233dd,
            0x2a1462b3
        ];
        uint256 chk = 1;
        for (uint256 p = 0; p < values.length; p++) {
            uint256 b = chk >> 25;
            chk = ((chk & 0x1ffffff) << 5) ^ values[p];
            for (uint256 i = 0; i < 5; i++) {
                if (((b >> i) & 1) == 1) {
                    chk ^= gen[i];
                }
            }
        }
        return chk;
    }

    // Converte `count` valores de 5 bits (a partir de `start`) em bytes de 8 bits (sem padding).
    function _convertBits5to8(uint8[] memory values, uint256 start, uint256 count)
        private
        pure
        returns (bytes memory)
    {
        uint256 acc = 0;
        uint256 bits = 0;
        bytes memory out = new bytes((count * 5) / 8);
        uint256 outIdx = 0;
        for (uint256 i = 0; i < count; i++) {
            acc = (acc << 5) | values[start + i];
            bits += 5;
            while (bits >= 8) {
                bits -= 8;
                out[outIdx] = bytes1(uint8((acc >> bits) & 0xff));
                outIdx++;
            }
        }
        return out;
    }
}
