import { expect } from "chai";
import { network } from "hardhat";
import { buildAddressProof } from "./helpers/proofFixtures.js";
import { deriveBtcIdentity, signBitcoinMessage, encodeP2WPKH } from "./helpers/bitcoinMessage.js";

const { ethers } = await network.create();

describe("BitcoinVerifier (real P2WPKH ownership binding)", function () {
  let bitcoinVerifier;

  before(async function () {
    const Harness = await ethers.getContractFactory("BitcoinVerifierHarness");
    bitcoinVerifier = await Harness.deploy();
    await bitcoinVerifier.waitForDeployment();
  });

  it("JS bech32 encoder matches the BIP173 vector", function () {
    const program = Buffer.from("751e76e8199196d454941c45d1b3a323f1433bd6", "hex");
    expect(encodeP2WPKH(program)).to.equal("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
  });

  it("Accepts a real proof bound to the address (sig + pubkey + hash160)", async function () {
    const proof = buildAddressProof("I control this address");
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(proof);
    expect(isValid).to.equal(true);
  });

  it("Rejects a pubkey that does not match the address hash160", async function () {
    const proof = buildAddressProof("msg a");
    const other = deriveBtcIdentity();
    // pubkey de outra identidade -> hash160 != hash160 do endereco
    const tampered = { ...proof, pubKeyX: other.pubKeyX, pubKeyY: other.pubKeyY };
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(tampered);
    expect(isValid).to.equal(false);
  });

  it("Rejects a signature from a different key", async function () {
    const proof = buildAddressProof("msg b");
    const other = deriveBtcIdentity();
    // assinatura de outra chave (mas pubkey/endereco originais) -> verifySig falha
    const badSig = signBitcoinMessage(other.sk, "msg b");
    const tampered = { ...proof, signature: badSig };
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(tampered);
    expect(isValid).to.equal(false);
  });

  it("Rejects an address the signer does not own (claiming someone else's address)", async function () {
    const mine = buildAddressProof("msg c");
    const victim = deriveBtcIdentity();
    // tenta reivindicar o endereco da vitima com a propria chave
    const tampered = { ...mine, btcAddress: victim.btcAddress };
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(tampered);
    expect(isValid).to.equal(false);
  });

  it("Rejects a malformed (zero) signature", async function () {
    const proof = buildAddressProof("msg d");
    const tampered = { ...proof, signature: "0x" + "00".repeat(65) };
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(tampered);
    expect(isValid).to.equal(false);
  });

  it("Accepts a real P2PKH (1...) ownership proof", async function () {
    const proof = buildAddressProof("p2pkh msg", "p2pkh");
    expect(proof.btcAddress.startsWith("1")).to.equal(true);
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(proof);
    expect(isValid).to.equal(true);
  });

  it("Accepts a real P2SH-P2WPKH (3...) ownership proof", async function () {
    const proof = buildAddressProof("p2sh msg", "p2sh");
    expect(proof.btcAddress.startsWith("3")).to.equal(true);
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(proof);
    expect(isValid).to.equal(true);
  });

  it("Rejects a P2PKH address claimed with the wrong key", async function () {
    const proof = buildAddressProof("p2pkh wrong", "p2pkh");
    const other = deriveBtcIdentity("p2pkh");
    const tampered = { ...proof, pubKeyX: other.pubKeyX, pubKeyY: other.pubKeyY };
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(tampered);
    expect(isValid).to.equal(false);
  });

  it("Rejects an unsupported taproot (bc1p...) address", async function () {
    const proof = buildAddressProof("taproot msg");
    const tampered = { ...proof, btcAddress: "bc1p" + proof.btcAddress.slice(4) };
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(tampered);
    expect(isValid).to.equal(false);
  });

  it("Rejects a high-s (malleable) signature [EIP-2 / low-s]", async function () {
    const proof = buildAddressProof("malleable msg");
    const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
    const sig = ethers.getBytes(proof.signature); // header(1) || r(32) || s(32), s e low-s
    const sLow = BigInt(ethers.hexlify(sig.slice(33, 65)));
    const sHigh = ethers.getBytes(ethers.zeroPadValue(ethers.toBeHex(N - sLow), 32));
    const malleable = ethers.hexlify(ethers.concat([sig.slice(0, 33), sHigh]));
    const tampered = { ...proof, signature: malleable };
    const [isValid] = await bitcoinVerifier.verifyAddressOwnership(tampered);
    expect(isValid).to.equal(false);
  });
});
