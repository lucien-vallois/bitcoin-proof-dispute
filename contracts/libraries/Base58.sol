// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title Base58
 * @notice Decodificador Base58Check para enderecos Bitcoin legados (P2PKH "1...", P2SH "3...").
 * @dev Trata zeros a esquerda corretamente (cada '1' inicial = um byte 0x00) e valida o checksum
 *      double-SHA256. Suporta o formato de 25 bytes: versao(1) + payload(20) + checksum(4).
 *      Validado contra vetores conhecidos (ver test/Base58.test.js).
 */
library Base58 {
    bytes internal constant ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

    /**
     * @dev Decodifica e valida um endereco Base58Check de 25 bytes.
     * @return ok    true se decodifica e o checksum confere
     * @return version byte de versao (0x00 = P2PKH, 0x05 = P2SH em mainnet)
     * @return payload os 20 bytes apos a versao (hash160)
     */
    function decodeCheck(string memory addr)
        internal
        pure
        returns (bool ok, uint8 version, bytes20 payload)
    {
        bytes memory dec = _decodeRaw(bytes(addr));
        if (dec.length != 25) return (false, 0, bytes20(0));

        // checksum = 4 primeiros bytes de dSHA256(version || payload)
        bytes memory body = new bytes(21);
        for (uint256 i = 0; i < 21; i++) body[i] = dec[i];
        bytes32 cs = sha256(abi.encodePacked(sha256(body)));
        for (uint256 i = 0; i < 4; i++) {
            if (dec[21 + i] != cs[i]) return (false, 0, bytes20(0));
        }

        bytes memory pb = new bytes(20);
        for (uint256 i = 0; i < 20; i++) pb[i] = dec[1 + i];
        bytes20 p;
        assembly ("memory-safe") {
            p := mload(add(pb, 0x20))
        }
        return (true, uint8(dec[0]), p);
    }

    /**
     * @dev Decodifica Base58 (sem checagem de checksum) para bytes big-endian.
     *      Retorna bytes vazios em caractere invalido.
     */
    function _decodeRaw(bytes memory s) private pure returns (bytes memory) {
        if (s.length == 0) return new bytes(0);

        // '1' inicial representa byte 0x00 a esquerda.
        uint256 zeros = 0;
        while (zeros < s.length && s[zeros] == "1") zeros++;

        // tamanho big-endian em base 256: ceil(len * log(58)/log(256))
        uint256 size = (s.length * 733) / 1000 + 1;
        bytes memory b256 = new bytes(size);

        for (uint256 i = 0; i < s.length; i++) {
            int256 ci = _charIndex(s[i]);
            if (ci < 0) return new bytes(0);
            uint256 carry = uint256(ci);
            for (uint256 j = size; j > 0; j--) {
                carry += 58 * uint256(uint8(b256[j - 1]));
                b256[j - 1] = bytes1(uint8(carry & 0xff));
                carry >>= 8;
            }
            if (carry != 0) return new bytes(0); // estouro do buffer (nao deve ocorrer)
        }

        // remove zeros computados a esquerda e prefixa os `zeros` explicitos.
        uint256 lead = 0;
        while (lead < size && b256[lead] == 0) lead++;

        bytes memory out = new bytes(zeros + (size - lead));
        uint256 k = zeros; // os primeiros `zeros` bytes ja sao 0x00
        for (uint256 i = lead; i < size; i++) {
            out[k] = b256[i];
            k++;
        }
        return out;
    }

    function _charIndex(bytes1 c) private pure returns (int256) {
        for (uint256 i = 0; i < 58; i++) {
            if (ALPHABET[i] == c) return int256(i);
        }
        return -1;
    }
}
