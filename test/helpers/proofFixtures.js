import { ethers } from "ethers";
import { deriveBtcIdentity, signBitcoinMessage } from "./bitcoinMessage.js";

/**
 * Prova de posse REAL: endereco bech32 derivado da chave + assinatura Bitcoin verificavel.
 */
function buildAddressProof(message, type = "p2wpkh", identity) {
  const id = identity ?? deriveBtcIdentity(type);
  const signature = signBitcoinMessage(id.sk, message);
  return {
    btcAddress: id.btcAddress,
    message,
    signature,
    pubKeyX: id.pubKeyX,
    pubKeyY: id.pubKeyY,
  };
}

function ownershipMessage({ chainId, verifyingContract, disputeId, claimant, role, btcAddress }) {
  return [
    "Bitcoin Proof Dispute",
    `chainId:${BigInt(chainId).toString()}`,
    `contract:${String(verifyingContract).toLowerCase()}`,
    `disputeId:${BigInt(disputeId).toString()}`,
    `claimant:${String(claimant).toLowerCase()}`,
    `role:${role}`,
    `btcAddress:${btcAddress}`,
  ].join("\n");
}

/**
 * Monta as duas provas de posse (duas chaves BTC distintas) e devolve os enderecos derivados.
 */
function buildValidProfitProof(params = {}) {
  const initialIdentity = params.initialIdentity ?? deriveBtcIdentity(params.initialType ?? "p2wpkh");
  const finalIdentity = params.finalIdentity ?? deriveBtcIdentity(params.finalType ?? "p2wpkh");
  const initialProof = buildAddressProof(
    params.initialMessage ?? "I control the initial BTC address",
    initialIdentity.type,
    initialIdentity
  );
  const finalProof = buildAddressProof(
    params.finalMessage ?? "I control the final BTC address",
    finalIdentity.type,
    finalIdentity
  );
  return {
    initialProof,
    finalProof,
    initialAddress: initialProof.btcAddress,
    finalAddress: finalProof.btcAddress,
    initialIdentity,
    finalIdentity,
  };
}

function bindProofMessages(bundle, params) {
  const initialMessage = ownershipMessage({
    ...params,
    role: "initial",
    btcAddress: bundle.initialAddress,
  });
  const finalMessage = ownershipMessage({
    ...params,
    role: "final",
    btcAddress: bundle.finalAddress,
  });

  bundle.initialProof = buildAddressProof(initialMessage, bundle.initialIdentity.type, bundle.initialIdentity);
  bundle.finalProof = buildAddressProof(finalMessage, bundle.finalIdentity.type, bundle.finalIdentity);
  return bundle;
}

function disputeTermsHash({
  claimant,
  challenger,
  initialAddress,
  finalAddress,
  initialAmount,
  claimedFinalAmount,
  minFinalAmount,
}) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "address", "bytes32", "bytes32", "uint64", "uint64", "uint64"],
      [
        claimant,
        challenger,
        ethers.keccak256(ethers.toUtf8Bytes(initialAddress)),
        ethers.keccak256(ethers.toUtf8Bytes(finalAddress)),
        initialAmount,
        claimedFinalAmount,
        minFinalAmount,
      ]
    )
  );
}

// Digest com separacao de dominio + termos da disputa, igual ao _recoverAttestation.
function attestationDigest(params) {
  const { chainId, verifyingContract, disputeId, subject, finalAmount, observedAt } = params;
  const termsHash = params.termsHash ?? disputeTermsHash(params);
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint256", "address", "uint256", "address", "bytes32", "uint256", "uint64"],
      [chainId, verifyingContract, disputeId, subject, termsHash, finalAmount, observedAt]
    )
  );
}

async function buildAttestation(oracleSigner, params) {
  const { chainId, verifyingContract, disputeId, subject, finalAmount, observedAt } = params;
  const digest = attestationDigest(params);
  const signature = await oracleSigner.signMessage(ethers.getBytes(digest));
  return { disputeId, subject, finalAmount, observedAt, signature };
}

async function buildAttestations(oracleSigners, params) {
  const out = [];
  for (const oracle of oracleSigners) {
    out.push(await buildAttestation(oracle, params));
  }
  return out;
}

export {
  buildAddressProof,
  buildValidProfitProof,
  bindProofMessages,
  ownershipMessage,
  buildAttestation,
  buildAttestations,
  disputeTermsHash,
  attestationDigest,
};
