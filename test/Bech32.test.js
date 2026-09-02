import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

describe("Bech32 P2WPKH decoder", function () {
  let bech32;

  before(async function () {
    const Bech32Test = await ethers.getContractFactory("Bech32Test");
    bech32 = await Bech32Test.deploy();
    await bech32.waitForDeployment();
  });

  it("Decodes the canonical BIP173 P2WPKH vector", async function () {
    // BIP173: bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4 -> program 751e76e8199196d454941c45d1b3a323f1433bd6
    const [ok, program] = await bech32.decode("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
    expect(ok).to.equal(true);
    expect(program.toLowerCase()).to.equal("0x751e76e8199196d454941c45d1b3a323f1433bd6");
  });

  it("Rejects a tampered checksum", async function () {
    // ultimo caractere alterado (t -> q)
    const [ok] = await bech32.decode("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3q4");
    expect(ok).to.equal(false);
  });

  it("Rejects a non-bc hrp (testnet)", async function () {
    const [ok] = await bech32.decode("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx");
    expect(ok).to.equal(false);
  });

  it("Rejects a P2WSH (32-byte program) address", async function () {
    // BIP173 P2WSH example (programa de 32 bytes) -> nao e P2WPKH
    const [ok] = await bech32.decode(
      "bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3"
    );
    expect(ok).to.equal(false);
  });

  it("Rejects garbage", async function () {
    const [ok] = await bech32.decode("not-an-address");
    expect(ok).to.equal(false);
  });

  it("Rejects uppercase / mixed-case addresses (BIP173)", async function () {
    const [okUpper] = await bech32.decode("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4");
    expect(okUpper).to.equal(false);
    const [okMixed] = await bech32.decode("bc1QW508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
    expect(okMixed).to.equal(false);
  });
});
