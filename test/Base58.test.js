import { expect } from "chai";
import { network } from "hardhat";
import { base58CheckEncode, deriveBtcIdentity } from "./helpers/bitcoinMessage.js";

const { ethers } = await network.create();

describe("Base58Check / BitcoinAddress", function () {
  let t;

  before(async function () {
    t = await (await ethers.getContractFactory("Base58Test")).deploy();
    await t.waitForDeployment();
  });

  it("decodes the canonical Base58Check vector (P2PKH, version 0x00)", async function () {
    // Vetor da Bitcoin wiki: version 0x00 + hash160 010966...273bee
    const [ok, version, payload] = await t.decodeCheck("16UwLL9Risc3QfPqBUvKofHmBQ7wMtjvM");
    expect(ok).to.equal(true);
    expect(version).to.equal(0);
    expect(payload.toLowerCase()).to.equal("0x010966776006953d5567439e5e39f86a0d273bee");
  });

  it("JS base58CheckEncode round-trips with the Solidity decoder", async function () {
    const payload = ethers.getBytes("0x" + "ab".repeat(20));
    const addr = base58CheckEncode(0x00, payload);
    const [ok, version, p] = await t.decodeCheck(addr);
    expect(ok).to.equal(true);
    expect(version).to.equal(0);
    expect(p).to.equal(ethers.hexlify(payload));
  });

  it("preserves leading zero bytes (payload starting with 0x00)", async function () {
    const payload = ethers.getBytes("0x00" + "11".repeat(19));
    const addr = base58CheckEncode(0x00, payload);
    const [ok, , p] = await t.decodeCheck(addr);
    expect(ok).to.equal(true);
    expect(p).to.equal(ethers.hexlify(payload));
  });

  it("rejects a corrupted checksum", async function () {
    const [ok] = await t.decodeCheck("16UwLL9Risc3QfPqBUvKofHmBQ7wMtjvX"); // ultimo char trocado
    expect(ok).to.equal(false);
  });

  it("rejects an invalid Base58 character (0 / O / I / l)", async function () {
    const [ok] = await t.decodeCheck("16UwLL9Risc3QfPqBUvKofHmBQ7wMtj0O");
    expect(ok).to.equal(false);
  });

  it("isSupported: P2WPKH / P2PKH / P2SH true; junk false", async function () {
    const p2sh = deriveBtcIdentity("p2sh");
    expect(await t.isSupported("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")).to.equal(true);
    expect(await t.isSupported("16UwLL9Risc3QfPqBUvKofHmBQ7wMtjvM")).to.equal(true);
    expect(await t.isSupported(p2sh.btcAddress)).to.equal(true);
    expect(p2sh.btcAddress.startsWith("3")).to.equal(true);
    expect(await t.isSupported("not-an-address")).to.equal(false);
    expect(await t.isSupported("")).to.equal(false);
  });

  it("ownsKey binds a P2SH address to hash160(redeemScript), not to the key hash", async function () {
    const id = deriveBtcIdentity("p2sh");
    const keyHash = ethers.ripemd160(ethers.sha256(compressed(id))); // hash160 da chave (bytes20)
    expect(await t.ownsKey(id.btcAddress, keyHash)).to.equal(true);
    // o keyHash sozinho NAO e o payload do endereco P2SH (que e o hash do redeem script)
    const [, , payload] = await t.decodeCheck(id.btcAddress);
    expect(payload).to.not.equal(keyHash);
  });
});

// compressed pubkey (33 bytes) a partir das coordenadas, para recomputar o hash160 da chave
function compressed(id) {
  const prefix = BigInt(id.pubKeyY) % 2n === 0n ? "0x02" : "0x03";
  return ethers.concat([prefix, id.pubKeyX]);
}
