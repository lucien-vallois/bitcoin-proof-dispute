// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./libraries/BitcoinSignature.sol";
import "./libraries/BitcoinAddress.sol";

/**
 * @title BitcoinVerifier
 * @notice Prova REAL de posse de um endereco Bitcoin (P2WPKH, P2PKH ou P2SH-P2WPKH).
 * @dev Library com funcoes `internal pure` — inlinada no DisputeResolver (sem CALL externa nem
 *      contrato deployado separado). Liga a assinatura ao endereco de verdade:
 *        1) deriva hash160 da chave publica fornecida;
 *        2) exige que o endereco reivindicado corresponda a essa chave (por tipo de endereco);
 *        3) verifica que a assinatura "Bitcoin Signed Message" foi feita por essa chave.
 *      Assim, ninguem prova posse de um endereco sem a chave privada correspondente.
 */
library BitcoinVerifier {
    struct AddressProof {
        string btcAddress;   // endereco Bitcoin (bc1q... / 1... / 3...)
        string message;      // mensagem assinada
        bytes signature;     // assinatura compacta Bitcoin (65 bytes: header || r || s)
        bytes32 pubKeyX;     // coordenada X da chave publica (secp256k1)
        bytes32 pubKeyY;     // coordenada Y da chave publica
    }

    /**
     * @dev Verifica posse real. Retorna (false, 0) em qualquer entrada invalida (nao reverte).
     * @return isValid true se a assinatura prova posse do endereco
     * @return keyHash160 hash160 da chave publica fornecida
     */
    function verifyAddressOwnership(
        AddressProof memory proof
    ) internal pure returns (bool isValid, bytes20 keyHash160) {
        if (bytes(proof.btcAddress).length == 0) return (false, bytes20(0));
        if (bytes(proof.message).length == 0) return (false, bytes20(0));
        if (proof.signature.length != 65) return (false, bytes20(0));
        if (proof.pubKeyX == bytes32(0)) return (false, bytes20(0));

        // 1) hash160 da chave publica fornecida
        keyHash160 = BitcoinSignature.hash160OfPubkey(proof.pubKeyX, proof.pubKeyY);
        bytes20 uncompressedKeyHash160 =
            BitcoinSignature.hash160OfUncompressedPubkey(proof.pubKeyX, proof.pubKeyY);

        // 2) o endereco reivindicado deve corresponder a essa chave (P2WPKH / P2PKH / P2SH-P2WPKH)
        if (!BitcoinAddress.ownsKey(proof.btcAddress, keyHash160, uncompressedKeyHash160)) {
            return (false, keyHash160);
        }

        // 3) a assinatura deve ter sido feita por essa chave
        bytes32 h = BitcoinSignature.bitcoinMessageHash(proof.message);
        if (!BitcoinSignature.verifySig(h, proof.signature, proof.pubKeyX, proof.pubKeyY)) {
            return (false, keyHash160);
        }

        return (true, keyHash160);
    }
}
