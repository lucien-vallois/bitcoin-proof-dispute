import { expect } from "chai";
import { createRequire } from "node:module";
import { ethers } from "ethers";

const require = createRequire(import.meta.url);
const { toUiInput } = require("../scripts/oracle-attest.cjs");

describe("oracle attestation UI output", function () {
  for (const satoshis of [20_000_000_000n, 12_345_678n]) {
    it(`preserves ${satoshis} satoshis through the BTC UI representation`, function () {
      const ui = toUiInput(ethers, satoshis, 1_700_000_000n, "0x1234");
      expect(ethers.parseUnits(ui.finalAmountBtc, 8)).to.equal(satoshis);
      expect(ui.observedAt).to.equal(1_700_000_000n);
      expect(ui.signature).to.equal("0x1234");
    });
  }
});
