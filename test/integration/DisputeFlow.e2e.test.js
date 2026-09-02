import { expect } from "chai";
import { network } from "hardhat";
import {
  buildValidProfitProof,
  bindProofMessages,
  buildAttestation,
  buildAttestations,
} from "../helpers/proofFixtures.js";
import { deriveBtcIdentity } from "../helpers/bitcoinMessage.js";

const { ethers, networkHelpers } = await network.create();
const { time } = networkHelpers;

const STATE = { PROOF_SUBMITTED: 2, RESOLVED: 3 };
const PROOF_STATUS = { VALID: 1, INVALID: 2 };
const STAKE = ethers.parseEther("1");
const VALIDATION_PERIOD = 24 * 60 * 60;

describe("Dispute flow E2E (real ownership + multi-oracle)", function () {
  let disputeResolver;
  let deployer, claimant, challenger, oracle, outsider, oracle2;
  let chainId, verifier;

  const initialSat = ethers.parseUnits("3", 8);
  const finalSat = ethers.parseUnits("200", 8);
  const minFinalSat = ethers.parseUnits("190", 8);
  const lowSat = ethers.parseUnits("50", 8);

  beforeEach(async function () {
    [deployer, claimant, challenger, oracle, outsider, oracle2] = await ethers.getSigners();
    const DisputeResolver = await ethers.getContractFactory("DisputeResolver", deployer);
    disputeResolver = await DisputeResolver.deploy();
    await disputeResolver.waitForDeployment();
    await disputeResolver.connect(deployer).addOracle(oracle.address);
    await disputeResolver.connect(deployer).setRequiredAttestations(1);
    await disputeResolver.connect(deployer).removeOracle(deployer.address);
    chainId = (await ethers.provider.getNetwork()).chainId;
    verifier = await disputeResolver.getAddress();
  });

  function terms(bundle) {
    return {
      claimant: claimant.address,
      challenger: challenger.address,
      initialAddress: bundle.initialAddress,
      finalAddress: bundle.finalAddress,
      initialAmount: initialSat,
      claimedFinalAmount: finalSat,
      minFinalAmount: minFinalSat,
    };
  }

  // injeta dominio, subject e termos da disputa nas atestacoes.
  function dom(bundle, extra) {
    return { chainId, verifyingContract: verifier, subject: claimant.address, ...terms(bundle), ...extra };
  }

  async function fundedDispute(bundle) {
    await disputeResolver.connect(claimant).createDispute(
      challenger.address,
      bundle.initialAddress,
      bundle.finalAddress,
      initialSat,
      finalSat,
      minFinalSat,
      { value: STAKE }
    );
    await disputeResolver.connect(challenger).depositChallengerStake(1, { value: STAKE });
    bindProofMessages(bundle, {
      chainId,
      verifyingContract: verifier,
      disputeId: 1,
      claimant: claimant.address,
    });
    return 1;
  }

  async function submit(id, finalAmount, observedAt, bundle, oracles = [oracle]) {
    const attestations = await buildAttestations(oracles, dom(bundle, { disputeId: id, finalAmount, observedAt }));
    return disputeResolver.connect(claimant).submitProof(id, bundle.initialProof, bundle.finalProof, attestations);
  }

  it("Happy path: real ownership + oracle quorum -> window -> claimant wins after window", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);

    let d = await disputeResolver.getDispute(id);
    expect(d.state).to.equal(STATE.PROOF_SUBMITTED);
    expect(d.proofStatus).to.equal(PROOF_STATUS.VALID);

    await time.increase(VALIDATION_PERIOD + 1);
    await expect(disputeResolver.resolve(id))
      .to.emit(disputeResolver, "DisputeResolved")
      .withArgs(id, claimant.address, STAKE * 2n);

    d = await disputeResolver.getDispute(id);
    expect(d.state).to.equal(STATE.RESOLVED);
    expect(await disputeResolver.getWithdrawable(id, claimant.address)).to.equal(STAKE * 2n);
    expect(await disputeResolver.getWithdrawable(id, challenger.address)).to.equal(0n); // perdedor recebe 0

    const before = await ethers.provider.getBalance(claimant.address);
    const tx = await disputeResolver.connect(claimant).withdraw(id);
    await expect(tx).to.emit(disputeResolver, "Withdrawn").withArgs(id, claimant.address, STAKE * 2n);
    const r = await tx.wait();
    const after = await ethers.provider.getBalance(claimant.address);
    expect(after + r.gasUsed * r.gasPrice - before).to.equal(STAKE * 2n);
  });

  it("Attested final below minimum -> resolves immediately, challenger wins", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, lowSat, t0, bundle);

    const d = await disputeResolver.getDispute(id);
    expect(d.state).to.equal(STATE.RESOLVED);
    expect(d.proofStatus).to.equal(PROOF_STATUS.INVALID);
    expect(await disputeResolver.getWithdrawable(id, challenger.address)).to.equal(STAKE * 2n);
  });

  it("Forged proof without a valid oracle attestation is rejected (C2)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    const forged = await buildAttestation(outsider, dom(bundle, { disputeId: id, finalAmount: finalSat, observedAt: t0 }));
    await expect(
      disputeResolver.connect(claimant).submitProof(id, bundle.initialProof, bundle.finalProof, [forged])
    ).to.be.revertedWithCustomError(disputeResolver, "InvalidAttestation");
  });

  it("Ownership proof not bound to the claimed address -> INVALID (C1)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    const other = deriveBtcIdentity();
    bundle.initialProof = { ...bundle.initialProof, pubKeyX: other.pubKeyX, pubKeyY: other.pubKeyY };

    const attestation = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: finalSat, observedAt: t0 }));
    await disputeResolver.connect(claimant).submitProof(id, bundle.initialProof, bundle.finalProof, [attestation]);

    const d = await disputeResolver.getDispute(id);
    expect(d.proofStatus).to.equal(PROOF_STATUS.INVALID);
    expect(await disputeResolver.getWithdrawable(id, challenger.address)).to.equal(STAKE * 2n);
  });

  it("Challenger flips a valid proof with a fresher contradicting attestation (C3)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);

    const counter = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: lowSat, observedAt: t0 + 5 }));
    await time.increase(10);
    await expect(
      disputeResolver.connect(challenger).challengeProof(id, [counter])
    ).to.emit(disputeResolver, "ProofChallenged");

    const d = await disputeResolver.getDispute(id);
    expect(d.state).to.equal(STATE.RESOLVED);
    expect(d.proofStatus).to.equal(PROOF_STATUS.INVALID);
    expect(await disputeResolver.getWithdrawable(id, challenger.address)).to.equal(STAKE * 2n);
  });

  it("accepts a zero-value counter-attestation as a valid contradiction", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);

    const counter = await buildAttestation(oracle, dom(bundle, {
      disputeId: id,
      finalAmount: 0n,
      observedAt: t0 + 5,
    }));
    await time.increase(10);

    await expect(disputeResolver.connect(challenger).challengeProof(id, [counter]))
      .to.emit(disputeResolver, "ProofChallenged");
    expect(await disputeResolver.getWithdrawable(id, challenger.address)).to.equal(STAKE * 2n);
  });

  it("Challenge fails when the fresher counter-attestation is expired", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const maxAge = Number(await disputeResolver.MAX_ATTESTATION_AGE());
    const now = await time.latest();
    const proofObservedAt = now - maxAge + 120;
    await submit(id, finalSat, proofObservedAt, bundle);

    const counterObservedAt = proofObservedAt + 10;
    const counter = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: lowSat, observedAt: counterObservedAt }));
    await time.increase(140);
    await expect(
      disputeResolver.connect(challenger).challengeProof(id, [counter])
    ).to.be.revertedWithCustomError(disputeResolver, "ChallengeFailed");
  });

  it("Challenge fails when the counter-attestation does not contradict the proof", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);

    const counter = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: finalSat, observedAt: t0 + 5 }));
    await time.increase(10);
    await expect(
      disputeResolver.connect(challenger).challengeProof(id, [counter])
    ).to.be.revertedWithCustomError(disputeResolver, "ChallengeFailed");
  });

  it("Attestation cannot be replayed on another contract (domain separation)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    // Atestacao assinada para OUTRO endereco de contrato -> dominio nao casa -> rejeitada.
    const wrongDomain = await buildAttestation(oracle, dom(bundle, {
      verifyingContract: outsider.address,
      disputeId: id,
      finalAmount: finalSat,
      observedAt: t0,
    }));
    await expect(
      disputeResolver.connect(claimant).submitProof(id, bundle.initialProof, bundle.finalProof, [wrongDomain])
    ).to.be.revertedWithCustomError(disputeResolver, "InvalidAttestation");
  });

  it("Claimant who never proves forfeits to the challenger (cancelDispute)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const dispute = await disputeResolver.getDispute(id);
    await time.increaseTo(dispute.deadline + 1n);

    await disputeResolver.connect(challenger).cancelDispute(id);
    const d = await disputeResolver.getDispute(id);
    expect(d.state).to.equal(STATE.RESOLVED);
    expect(await disputeResolver.getWithdrawable(id, challenger.address)).to.equal(STAKE * 2n);
    expect(await disputeResolver.getWithdrawable(id, claimant.address)).to.equal(0n);
  });

  it("Full flow works with legacy P2PKH (1...) addresses", async function () {
    const bundle = buildValidProfitProof({ initialType: "p2pkh", finalType: "p2pkh" });
    expect(bundle.finalAddress.startsWith("1")).to.equal(true);
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);

    const d = await disputeResolver.getDispute(id);
    expect(d.state).to.equal(STATE.PROOF_SUBMITTED);
    expect(d.proofStatus).to.equal(PROOF_STATUS.VALID);
  });

  it("Full flow works with legacy uncompressed P2PKH (1...) addresses", async function () {
    const bundle = buildValidProfitProof({ initialType: "p2pkh-uncompressed", finalType: "p2pkh-uncompressed" });
    expect(bundle.finalAddress.startsWith("1")).to.equal(true);
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);

    const d = await disputeResolver.getDispute(id);
    expect(d.state).to.equal(STATE.PROOF_SUBMITTED);
    expect(d.proofStatus).to.equal(PROOF_STATUS.VALID);
  });

  it("submitProof after the proof deadline reverts (ProofDeadlinePassed)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const dispute = await disputeResolver.getDispute(id);
    await time.increaseTo(dispute.deadline + 1n);
    const t0 = await time.latest();
    const att = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: finalSat, observedAt: t0 }));
    await expect(
      disputeResolver.connect(claimant).submitProof(id, bundle.initialProof, bundle.finalProof, [att])
    ).to.be.revertedWithCustomError(disputeResolver, "ProofDeadlinePassed");
  });

  it("resolve before the window reverts (ValidationDeadlineNotPassed)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);
    await expect(disputeResolver.resolve(id)).to.be.revertedWithCustomError(
      disputeResolver,
      "ValidationDeadlineNotPassed"
    );
  });

  it("challengeProof after the window reverts (ValidationDeadlinePassed)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);
    await time.increase(VALIDATION_PERIOD + 1);
    const counter = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: lowSat, observedAt: t0 + 5 }));
    await expect(
      disputeResolver.connect(challenger).challengeProof(id, [counter])
    ).to.be.revertedWithCustomError(disputeResolver, "ValidationDeadlinePassed");
  });

  it("submitProof by a non-participant reverts (NotParticipant)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    const att = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: finalSat, observedAt: t0 }));
    await expect(
      disputeResolver.connect(outsider).submitProof(id, bundle.initialProof, bundle.finalProof, [att])
    ).to.be.revertedWithCustomError(disputeResolver, "NotParticipant");
  });

  it("withdraw twice: the second call reverts", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);
    await time.increase(VALIDATION_PERIOD + 1);
    await disputeResolver.resolve(id);
    await disputeResolver.connect(claimant).withdraw(id);
    await expect(disputeResolver.connect(claimant).withdraw(id)).to.be.revertedWithCustomError(
      disputeResolver,
      "NothingToWithdraw"
    );
  });

  it("Fund conservation: winner leva o pote, perdedor 0, contrato zera apos saque", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);
    await time.increase(VALIDATION_PERIOD + 1);
    await disputeResolver.resolve(id);

    const wClaim = await disputeResolver.getWithdrawable(id, claimant.address);
    const wChall = await disputeResolver.getWithdrawable(id, challenger.address);
    expect(wClaim + wChall).to.equal(STAKE * 2n); // conservacao
    expect(wChall).to.equal(0n); // perdedor recebe 0

    await disputeResolver.connect(claimant).withdraw(id);
    expect(await ethers.provider.getBalance(await disputeResolver.getAddress())).to.equal(0n);
  });

  it("challengeProof pelo reclamante (nao o desafiante) reverte NotChallenger", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);
    const counter = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: lowSat, observedAt: t0 + 5 }));
    await time.increase(10);
    await expect(disputeResolver.connect(claimant).challengeProof(id, [counter]))
      .to.be.revertedWithCustomError(disputeResolver, "NotChallenger");
  });

  it("pause() does not block submitProof for an already funded dispute", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await disputeResolver.connect(deployer).pause();
    const att = await buildAttestation(oracle, dom(bundle, { disputeId: id, finalAmount: finalSat, observedAt: t0 }));
    await expect(
      disputeResolver.connect(claimant).submitProof(id, bundle.initialProof, bundle.finalProof, [att])
    ).to.emit(disputeResolver, "ProofSubmitted");
  });

  it("withdraw de disputa RESOLVED funciona mesmo pausado (pause nao prende fundos)", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle);
    const t0 = await time.latest();
    await submit(id, finalSat, t0, bundle);
    await time.increase(VALIDATION_PERIOD + 1);
    await disputeResolver.resolve(id);
    await disputeResolver.connect(deployer).pause();

    const before = await ethers.provider.getBalance(claimant.address);
    const tx = await disputeResolver.connect(claimant).withdraw(id);
    const r = await tx.wait();
    const after = await ethers.provider.getBalance(claimant.address);
    expect(after + r.gasUsed * r.gasPrice - before).to.equal(STAKE * 2n);
  });

  it("withdraw para contrato que rejeita ETH -> WithdrawFailed e a divida PERSISTE", async function () {
    const rej = await (await ethers.getContractFactory("RejectingReceiver")).deploy();
    await rej.waitForDeployment();
    const rejAddr = await rej.getAddress();
    const resolverAddr = await disputeResolver.getAddress();
    const bundle = buildValidProfitProof();

    await disputeResolver.connect(claimant).createDispute(
      rejAddr, bundle.initialAddress, bundle.finalAddress, initialSat, finalSat, minFinalSat, { value: STAKE });
    await rej.deposit(resolverAddr, 1, { value: STAKE });

    const d = await disputeResolver.getDispute(1);
    await time.increaseTo(d.deadline + 1n);
    await disputeResolver.cancelDispute(1); // desafiante (contrato) vence por falta de prova
    expect(await disputeResolver.getWithdrawable(1, rejAddr)).to.equal(STAKE * 2n);

    await expect(rej.doWithdraw(resolverAddr, 1)).to.be.revertedWithCustomError(disputeResolver, "WithdrawFailed");
    // CEI: o revert desfaz o zeramento -> a divida continua resgatavel
    expect(await disputeResolver.getWithdrawable(1, rejAddr)).to.equal(STAKE * 2n);
  });

  it("withdraw em disputa nao-resolvida (FUNDED) reverte NotWithdrawable", async function () {
    const bundle = buildValidProfitProof();
    const id = await fundedDispute(bundle); // estado FUNDED
    await expect(disputeResolver.connect(claimant).withdraw(id))
      .to.be.revertedWithCustomError(disputeResolver, "NotWithdrawable");
  });

  describe("threshold 2-de-N", function () {
    beforeEach(async function () {
      await disputeResolver.connect(deployer).addOracle(oracle2.address);
      await disputeResolver.connect(deployer).setRequiredAttestations(2);
    });

    it("Single attestation under a 2-of-N quorum is rejected", async function () {
      const bundle = buildValidProfitProof();
      const id = await fundedDispute(bundle);
      const t0 = await time.latest();
      await expect(submit(id, finalSat, t0, bundle, [oracle])).to.be.revertedWithCustomError(
        disputeResolver,
        "InvalidAttestation"
      );
    });

    it("submitProof rejects more attestations than the oracle set size", async function () {
      const bundle = buildValidProfitProof();
      const id = await fundedDispute(bundle);
      const t0 = await time.latest();
      const attestations = await buildAttestations(
        [oracle, oracle2, oracle],
        dom(bundle, { disputeId: id, finalAmount: finalSat, observedAt: t0 })
      );

      await expect(
        disputeResolver.connect(claimant).submitProof(id, bundle.initialProof, bundle.finalProof, attestations)
      ).to.be.revertedWithCustomError(disputeResolver, "TooManyAttestations")
        .withArgs(3, 2);
    });

    it("Two distinct oracle attestations satisfy the 2-of-N quorum", async function () {
      const bundle = buildValidProfitProof();
      const id = await fundedDispute(bundle);
      const t0 = await time.latest();
      await submit(id, finalSat, t0, bundle, [oracle, oracle2]);

      const d = await disputeResolver.getDispute(id);
      expect(d.state).to.equal(STATE.PROOF_SUBMITTED);
      expect(d.proofStatus).to.equal(PROOF_STATUS.VALID);
    });

    it("Two distinct counter-attestations satisfy the 2-of-N challenge quorum", async function () {
      const bundle = buildValidProfitProof();
      const id = await fundedDispute(bundle);
      const t0 = await time.latest();
      await submit(id, finalSat, t0, bundle, [oracle, oracle2]);

      const counterAttestations = await buildAttestations(
        [oracle, oracle2],
        dom(bundle, { disputeId: id, finalAmount: lowSat, observedAt: t0 + 5 })
      );
      await time.increase(10);

      await expect(
        disputeResolver.connect(challenger).challengeProof(id, counterAttestations)
      ).to.emit(disputeResolver, "ProofChallenged");

      const d = await disputeResolver.getDispute(id);
      expect(d.state).to.equal(STATE.RESOLVED);
      expect(d.proofStatus).to.equal(PROOF_STATUS.INVALID);
    });

    it("challengeProof rejects more counter-attestations than the oracle set size", async function () {
      const bundle = buildValidProfitProof();
      const id = await fundedDispute(bundle);
      const t0 = await time.latest();
      await submit(id, finalSat, t0, bundle, [oracle, oracle2]);

      const counterAttestations = await buildAttestations(
        [oracle, oracle2, oracle],
        dom(bundle, { disputeId: id, finalAmount: lowSat, observedAt: t0 + 5 })
      );
      await time.increase(10);

      await expect(
        disputeResolver.connect(challenger).challengeProof(id, counterAttestations)
      ).to.be.revertedWithCustomError(disputeResolver, "TooManyAttestations")
        .withArgs(3, 2);
    });

    it("Duplicate signatures from the same oracle do not satisfy the quorum", async function () {
      const bundle = buildValidProfitProof();
      const id = await fundedDispute(bundle);
      const t0 = await time.latest();
      await expect(submit(id, finalSat, t0, bundle, [oracle, oracle])).to.be.revertedWithCustomError(
        disputeResolver,
        "InvalidAttestation"
      );
    });
  });
});
