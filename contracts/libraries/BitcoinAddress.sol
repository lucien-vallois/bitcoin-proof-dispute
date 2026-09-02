// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Bech32.sol";
import "./Base58.sol";
import "./BitcoinSignature.sol";

/**
 * @title BitcoinAddress
 * @notice Liga um endereco Bitcoin ao hash160 de uma chave publica, por tipo de endereco.
 * @dev Tipos suportados (todos single-key, ECDSA):
 *        - P2WPKH  (bech32, "bc1q..."): witness program == hash160(pubkey)
 *        - P2PKH   (Base58, "1...", versao 0x00): payload == hash160(pubkey)
 *        - P2SH-P2WPKH (Base58, "3...", versao 0x05): payload == hash160(0x0014 || hash160(pubkey))
 *      P2TR (taproot, "bc1p...") usa Schnorr e NAO e suportado (fora do alcance do ecrecover).
 */
library BitcoinAddress {
    /**
     * @dev true se `addr` tem o prefixo bech32 mainnet "bc1" (HRP "bc" + separador "1").
     *      Triagem barata antes de decodificar; nao valida checksum nem witness program.
     */
    function _isBech32Mainnet(bytes memory s) private pure returns (bool) {
        return s.length >= 3 && s[0] == "b" && s[1] == "c" && s[2] == "1";
    }

    /**
     * @dev true se `addr` corresponde a uma chave publica. P2WPKH/P2SH-P2WPKH usam a chave
     *      comprimida; P2PKH legado pode ter sido criado com chave comprimida ou nao comprimida.
     */
    function ownsKey(
        string memory addr,
        bytes20 compressedKeyHash160,
        bytes20 uncompressedKeyHash160
    ) internal pure returns (bool) {
        bytes memory s = bytes(addr);

        // P2WPKH (bech32 mainnet "bc1...")
        if (_isBech32Mainnet(s)) {
            (bool ok, bytes20 program) = Bech32.decodeP2WPKH(addr);
            return ok && program == compressedKeyHash160;
        }

        (bool okB58, uint8 version, bytes20 payload) = Base58.decodeCheck(addr);
        if (!okB58) return false;

        if (version == 0x00) {
            // P2PKH: historicamente pode usar pubkey comprimida ou nao comprimida.
            return payload == compressedKeyHash160 || payload == uncompressedKeyHash160;
        }
        if (version == 0x05) {
            // P2SH-P2WPKH: payload = hash160(redeemScript), redeemScript = OP_0 PUSH20 <hash160(pubkey)>
            bytes memory redeem = abi.encodePacked(bytes1(0x00), bytes1(0x14), compressedKeyHash160);
            return payload == BitcoinSignature.hash160(redeem);
        }
        return false;
    }

    /**
     * @dev true se `addr` e um endereco de tipo suportado e bem-formado (sem checar posse).
     *      Usado para validar cedo no createDispute e evitar disputas com endereco improvavel.
     */
    function isSupported(string memory addr) internal pure returns (bool) {
        bytes memory s = bytes(addr);
        if (_isBech32Mainnet(s)) {
            (bool ok, ) = Bech32.decodeP2WPKH(addr);
            return ok;
        }
        (bool okB58, uint8 version, ) = Base58.decodeCheck(addr);
        return okB58 && (version == 0x00 || version == 0x05);
    }
}
