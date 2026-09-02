import { expect } from "chai";
import { network } from "hardhat";
import { buildValidProfitProof, bindProofMessages, buildAttestation } from "./helpers/proofFixtures.js";

const { ethers, networkHelpers } = await network.create();
const { time } = networkHelpers;

// DisputeState: CREATED=0, FUNDED=1, PROOF_SUBMITTED=2, RESOLVED=3, CANCELLED=4
// ProofStatus: NONE=0, VALID=1, INVALID=2
const STATE = { CREATED: 0, FUNDED: 1, PROOF_SUBMITTED: 2, RESOLVED: 3, CANCELLED: 4 };
const PROOF_STATUS = { NONE: 0, VALID: 1, INVALID: 2 };

// Enderecos P2WPKH validos (derivados); createDispute agora valida o formato.
const ADDR = buildValidProfitProof();

describe("DisputeResolver Contract", function () {
  let disputeResolver;
  let owner, claimant, challenger, addr3;
  let chainId, verifier;

  const INITIAL_SAT = ethers.parseUnits("3", 8);
  const FINAL_SAT = ethers.parseUnits("200", 8);
  const MIN_FINAL_SAT = ethers.parseUnits("190", 8);
  const STAKE_AMOUNT = ethers.parseEther("10"); // 10 MATIC de aposta

  function attestationParams(bundle, disputeId, overrides = {}) {
    return {
      chainId,
      verifyingContract: verifier,
      disputeId,
      subject: claimant.address,
      claimant: claimant.address,
      challenger: challenger.address,
      initialAddress: bundle.initialAddress,
      finalAddress: bundle.finalAddress,
      initialAmount: INITIAL_SAT,
      claimedFinalAmount: FINAL_SAT,
      minFinalAmount: MIN_FINAL_SAT,
      ...overrides,
    };
  }

  beforeEach(async function () {
    [owner, claimant, challenger, addr3] = await ethers.getSigners();

    const DisputeResolver = await ethers.getContractFactory("DisputeResolver");
    disputeResolver = await DisputeResolver.deploy();
    await disputeResolver.waitForDeployment();
    chainId = (await ethers.provider.getNetwork()).chainId;
    verifier = await disputeResolver.getAddress();
  });

  describe("Deployment", function () {
    it("Should deploy successfully", async function () {
      expect(await disputeResolver.getAddress()).to.be.properAddress;
    });

    it("Should initialize with correct state", async function () {
      expect(await disputeResolver.disputeCounter()).to.equal(0);
    });
  });

  describe("createDispute", function () {
    it("Should create a new dispute", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address,
          "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
          "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
          ethers.parseUnits("3", 8), // 3 BTC em satoshis
          ethers.parseUnits("200", 8), // 200 BTC em satoshis
          ethers.parseUnits("190", 8), // 190 BTC mínimo (slippage protection)
          { value: STAKE_AMOUNT }
        )
      ).to.emit(disputeResolver, "DisputeCreated");

      const dispute = await disputeResolver.getDispute(1);
      expect(dispute.claimant).to.equal(claimant.address);
      expect(dispute.challenger).to.equal(challenger.address);
      expect(dispute.claimantStake).to.equal(STAKE_AMOUNT);
      expect(await disputeResolver.activeDisputeCount()).to.equal(1);
    });

    it("Should reject zero stake", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address,
          "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
          "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
          ethers.parseUnits("3", 8),
          ethers.parseUnits("200", 8),
          ethers.parseUnits("190", 8),
          { value: 0 }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "StakeMustBeGreaterThanZero");
    });

    it("Should reject invalid challenger", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          ethers.ZeroAddress,
          "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
          "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
          ethers.parseUnits("3", 8),
          ethers.parseUnits("200", 8),
          ethers.parseUnits("190", 8),
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidChallenger");
    });

    it("Should reject self-challenge", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          claimant.address,
          "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
          "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
          ethers.parseUnits("3", 8),
          ethers.parseUnits("200", 8),
          ethers.parseUnits("190", 8),
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "CannotChallengeYourself");
    });
  });

  describe("depositChallengerStake", function () {
    let disputeId;

    beforeEach(async function () {
      await disputeResolver.connect(claimant).createDispute(
        challenger.address,
        ADDR.initialAddress,
        ADDR.finalAddress,
        ethers.parseUnits("3", 8),
        ethers.parseUnits("200", 8),
        ethers.parseUnits("190", 8),
        { value: STAKE_AMOUNT }
      );
      disputeId = 1;
    });

    it("Should allow challenger to deposit stake", async function () {
      await expect(
        disputeResolver.connect(challenger).depositChallengerStake(
          disputeId,
          { value: STAKE_AMOUNT }
        )
      ).to.emit(disputeResolver, "StakeDeposited");

      const dispute = await disputeResolver.getDispute(disputeId);
      expect(dispute.challengerStake).to.equal(STAKE_AMOUNT);
      expect(dispute.state).to.equal(STATE.FUNDED);
    });

    it("Should reject deposit from non-challenger", async function () {
      await expect(
        disputeResolver.connect(addr3).depositChallengerStake(
          disputeId,
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "NotChallenger");
    });

    it("Should reject zero stake", async function () {
      await expect(
        disputeResolver.connect(challenger).depositChallengerStake(
          disputeId,
          { value: 0 }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "StakeMustBeGreaterThanZero");
    });

    it("Should reject a challenger stake different from the claimant stake", async function () {
      await expect(
        disputeResolver.connect(challenger).depositChallengerStake(
          disputeId,
          { value: STAKE_AMOUNT - 1n }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "StakeMismatch")
        .withArgs(STAKE_AMOUNT, STAKE_AMOUNT - 1n);
    });

    it("Should reject funding after the setup period expires", async function () {
      const dispute = await disputeResolver.getDispute(disputeId);
      await time.increaseTo(dispute.createdAt + 3n * 24n * 60n * 60n + 1n);

      await expect(
        disputeResolver.connect(challenger).depositChallengerStake(
          disputeId,
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "FundingPeriodExpired");
    });
  });

  describe("submitProof", function () {
    let disputeId;
    let bundle;

    beforeEach(async function () {
      bundle = buildValidProfitProof();
      await disputeResolver.connect(claimant).createDispute(
        challenger.address,
        bundle.initialAddress,
        bundle.finalAddress,
        ethers.parseUnits("3", 8),
        ethers.parseUnits("200", 8),
        ethers.parseUnits("190", 8),
        { value: STAKE_AMOUNT }
      );
      disputeId = 1;

      await disputeResolver.connect(challenger).depositChallengerStake(
        disputeId,
        { value: STAKE_AMOUNT }
      );
      bindProofMessages(bundle, {
        chainId,
        verifyingContract: verifier,
        disputeId,
        claimant: claimant.address,
      });
    });

    it("Should accept a valid proof and open the validation window", async function () {
      const { initialProof, finalProof } = bundle;
      const attestation = await buildAttestation(owner, attestationParams(bundle, disputeId, {
        finalAmount: ethers.parseUnits("200", 8),
        observedAt: await time.latest(),
      }));

      await expect(
        disputeResolver.connect(claimant).submitProof(disputeId, initialProof, finalProof, [attestation])
      ).to.emit(disputeResolver, "ProofSubmitted");

      const dispute = await disputeResolver.getDispute(disputeId);
      // Validacao NAO e sincrona: abre janela de contestacao (C3)
      expect(dispute.state).to.equal(STATE.PROOF_SUBMITTED);
      expect(dispute.proofStatus).to.equal(PROOF_STATUS.VALID);
    });

    it("keeps the dispute oracle snapshot stable across an admin rotation", async function () {
      const { initialProof, finalProof } = bundle;
      await disputeResolver.connect(owner).addOracle(addr3.address);
      await disputeResolver.connect(owner).removeOracle(owner.address);

      expect(await disputeResolver.isOracle(owner.address)).to.equal(false);
      expect(await disputeResolver.isAuthorizedOracleForDispute(disputeId, owner.address)).to.equal(true);
      expect(await disputeResolver.isAuthorizedOracleForDispute(disputeId, addr3.address)).to.equal(false);
      expect(await disputeResolver.getDisputeOracleConfig(disputeId)).to.deep.equal([1n, 1n]);

      const observedAt = await time.latest();
      const newOracleAttestation = await buildAttestation(addr3, attestationParams(bundle, disputeId, {
        finalAmount: FINAL_SAT,
        observedAt,
      }));
      await expect(
        disputeResolver.connect(claimant).submitProof(
          disputeId,
          initialProof,
          finalProof,
          [newOracleAttestation]
        )
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidAttestation");

      const snapshottedAttestation = await buildAttestation(owner, attestationParams(bundle, disputeId, {
        finalAmount: FINAL_SAT,
        observedAt,
      }));
      await expect(
        disputeResolver.connect(claimant).submitProof(
          disputeId,
          initialProof,
          finalProof,
          [snapshottedAttestation]
        )
      ).to.emit(disputeResolver, "ProofSubmitted");
    });

    it("Should reject an attestation not signed by the oracle", async function () {
      const { initialProof, finalProof } = bundle;
      const forged = await buildAttestation(addr3, attestationParams(bundle, disputeId, {
        finalAmount: ethers.parseUnits("200", 8),
        observedAt: await time.latest(),
      }));

      await expect(
        disputeResolver.connect(claimant).submitProof(disputeId, initialProof, finalProof, [forged])
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidAttestation");
    });

    it("Should reject an expired oracle attestation", async function () {
      const { initialProof, finalProof } = bundle;
      const observedAt = await time.latest();
      const attestation = await buildAttestation(owner, attestationParams(bundle, disputeId, {
        finalAmount: ethers.parseUnits("200", 8),
        observedAt,
      }));

      const maxAge = Number(await disputeResolver.MAX_ATTESTATION_AGE());
      await time.increase(maxAge + 1);

      await expect(
        disputeResolver.connect(claimant).submitProof(disputeId, initialProof, finalProof, [attestation])
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidAttestation");
    });

    it("Should reject proof submission from non-claimant", async function () {
      const { initialProof, finalProof } = bundle;
      const attestation = await buildAttestation(owner, attestationParams(bundle, disputeId, {
        finalAmount: ethers.parseUnits("200", 8),
        observedAt: await time.latest(),
      }));

      await expect(
        disputeResolver.connect(challenger).submitProof(disputeId, initialProof, finalProof, [attestation])
      ).to.be.revertedWithCustomError(disputeResolver, "OnlyClaimantCanSubmitProof");
    });

    it("Should invalidate replayed Bitcoin messages from another dispute context", async function () {
      const staleBundle = buildValidProfitProof({
        initialIdentity: bundle.initialIdentity,
        finalIdentity: bundle.finalIdentity,
      });
      bindProofMessages(staleBundle, {
        chainId,
        verifyingContract: verifier,
        disputeId: 999,
        claimant: claimant.address,
      });
      const attestation = await buildAttestation(owner, attestationParams(bundle, disputeId, {
        finalAmount: ethers.parseUnits("200", 8),
        observedAt: await time.latest(),
      }));

      await disputeResolver.connect(claimant).submitProof(
        disputeId,
        staleBundle.initialProof,
        staleBundle.finalProof,
        [attestation]
      );

      const dispute = await disputeResolver.getDispute(disputeId);
      expect(dispute.state).to.equal(STATE.RESOLVED);
      expect(dispute.proofStatus).to.equal(PROOF_STATUS.INVALID);
      expect(await disputeResolver.getWithdrawable(disputeId, challenger.address)).to.equal(STAKE_AMOUNT * 2n);
    });
  });

  describe("cancelDispute", function () {
    let disputeId;

    beforeEach(async function () {
      await disputeResolver.connect(claimant).createDispute(
        challenger.address,
        ADDR.initialAddress,
        ADDR.finalAddress,
        ethers.parseUnits("3", 8),
        ethers.parseUnits("200", 8),
        ethers.parseUnits("190", 8),
        { value: STAKE_AMOUNT }
      );
      disputeId = 1;

      await disputeResolver.connect(challenger).depositChallengerStake(
        disputeId,
        { value: STAKE_AMOUNT }
      );
    });

    it("Should resolve to the challenger when the claimant never proves", async function () {
      const dispute = await disputeResolver.getDispute(disputeId);
      const deadline = dispute.deadline;

      await time.increaseTo(deadline + 1n);

      await expect(
        disputeResolver.connect(challenger).cancelDispute(disputeId)
      ).to.emit(disputeResolver, "DisputeResolved");

      const disputeAfter = await disputeResolver.getDispute(disputeId);
      expect(disputeAfter.state).to.equal(STATE.RESOLVED);
      expect(await disputeResolver.getWithdrawable(disputeId, challenger.address)).to.equal(STAKE_AMOUNT * 2n);
      expect(await disputeResolver.getWithdrawable(disputeId, claimant.address)).to.equal(0n);
    });

    it("Should reject cancellation before deadline", async function () {
      await expect(
        disputeResolver.cancelDispute(disputeId)
      ).to.be.revertedWithCustomError(disputeResolver, "ProofPeriodNotExpired");
    });
  });

  describe("refundIfUnfunded", function () {
    let disputeId;

    beforeEach(async function () {
      await disputeResolver.connect(claimant).createDispute(
        challenger.address,
        ADDR.initialAddress,
        ADDR.finalAddress,
        ethers.parseUnits("3", 8),
        ethers.parseUnits("200", 8),
        ethers.parseUnits("190", 8),
        { value: STAKE_AMOUNT }
      );
      disputeId = 1;
    });

    it("Should refund claimant if challenger doesn't fund", async function () {
      const dispute = await disputeResolver.getDispute(disputeId);
      const setupPeriod = 3 * 24 * 60 * 60; // 3 days

      // Avança o tempo além do período de setup
      await time.increase(setupPeriod + 1);

      await expect(
        disputeResolver.connect(claimant).refundIfUnfunded(disputeId)
      ).to.emit(disputeResolver, "DisputeCancelled");

      const disputeAfter = await disputeResolver.getDispute(disputeId);
      expect(disputeAfter.state).to.equal(STATE.CANCELLED);
      expect(await disputeResolver.activeDisputeCount()).to.equal(0);
    });

    it("Should reject refund before setup period expires", async function () {
      await expect(
        disputeResolver.connect(addr3).refundIfUnfunded(disputeId)
      ).to.be.revertedWithCustomError(disputeResolver, "SetupPeriodNotExpired");
    });

    it("allows anyone to expire an unfunded dispute without redirecting the refund", async function () {
      await disputeResolver.connect(owner).pause();
      await time.increase(3 * 24 * 60 * 60 + 1);

      await expect(disputeResolver.connect(addr3).refundIfUnfunded(disputeId))
        .to.emit(disputeResolver, "DisputeCancelled")
        .withArgs(disputeId, addr3.address);

      expect(await disputeResolver.getWithdrawable(disputeId, claimant.address)).to.equal(STAKE_AMOUNT);
      expect(await disputeResolver.getWithdrawable(disputeId, addr3.address)).to.equal(0);
      expect(await disputeResolver.activeDisputeCount()).to.equal(0);
      await expect(disputeResolver.connect(owner).addOracle(addr3.address))
        .to.emit(disputeResolver, "OracleAdded");
    });

    it("rejects cleanup of a non-existent ID without changing the active count", async function () {
      expect(await disputeResolver.activeDisputeCount()).to.equal(1);
      await expect(disputeResolver.connect(addr3).refundIfUnfunded(999))
        .to.be.revertedWithCustomError(disputeResolver, "DisputeDoesNotExist");
      expect(await disputeResolver.activeDisputeCount()).to.equal(1);
    });
  });

  describe("Admin Functions", function () {
    it("Should allow owner to pause", async function () {
      await expect(
        disputeResolver.connect(owner).pause()
      ).to.emit(disputeResolver, "Paused");
    });

    it("Should allow owner to unpause", async function () {
      await disputeResolver.connect(owner).pause();
      await expect(
        disputeResolver.connect(owner).unpause()
      ).to.emit(disputeResolver, "Unpaused");
    });

    it("Should reject pause from non-owner", async function () {
      await expect(
        disputeResolver.connect(claimant).pause()
      ).to.be.revertedWithCustomError(disputeResolver, "OwnableUnauthorizedAccount");
    });
  });

  describe("getUserDisputes", function () {
    const create = () => disputeResolver.connect(claimant).createDispute(
      challenger.address,
      ADDR.initialAddress,
      ADDR.finalAddress,
      ethers.parseUnits("3", 8),
      ethers.parseUnits("200", 8),
      ethers.parseUnits("190", 8),
      { value: STAKE_AMOUNT }
    );

    it("adds the challenger only after the challenger accepts and funds", async function () {
      await create();

      expect(await disputeResolver.getUserDisputeCount(claimant.address)).to.equal(1);
      expect(await disputeResolver.getUserDisputeCount(challenger.address)).to.equal(0);

      await disputeResolver.connect(challenger).depositChallengerStake(1, { value: STAKE_AMOUNT });

      expect(await disputeResolver.getUserDisputeCount(challenger.address)).to.equal(1);
      expect(await disputeResolver.getUserDisputes(challenger.address, 0, 50)).to.deep.equal([1n]);
    });

    it("returns bounded pages and an empty page outside the range", async function () {
      await create();
      await create();
      await create();

      expect(await disputeResolver.getUserDisputeCount(claimant.address)).to.equal(3);
      expect(await disputeResolver.getUserDisputes(claimant.address, 0, 2)).to.deep.equal([1n, 2n]);
      expect(await disputeResolver.getUserDisputes(claimant.address, 2, 2)).to.deep.equal([3n]);
      expect(await disputeResolver.getUserDisputes(claimant.address, 3, 2)).to.deep.equal([]);
      expect(await disputeResolver.getUserDisputes(claimant.address, 0, 0)).to.deep.equal([]);
    });

    it("rejects a page larger than the hard limit", async function () {
      await disputeResolver.connect(claimant).createDispute(
        challenger.address,
        ADDR.initialAddress,
        ADDR.finalAddress,
        ethers.parseUnits("3", 8),
        ethers.parseUnits("200", 8),
        ethers.parseUnits("190", 8),
        { value: STAKE_AMOUNT }
      );

      await expect(disputeResolver.getUserDisputes(claimant.address, 0, 51))
        .to.be.revertedWithCustomError(disputeResolver, "PageSizeTooLarge")
        .withArgs(51, 50);
    });
  });

  describe("Validacao e admin (hardening)", function () {
    it("createDispute rejects minFinalAmount = 0", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address, ADDR.initialAddress, ADDR.finalAddress,
          ethers.parseUnits("3", 8), ethers.parseUnits("200", 8), 0n,
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidAmount");
    });

    it("createDispute rejects a minimum equal to or below the declared baseline", async function () {
      const initial = ethers.parseUnits("100", 8);
      const final = ethers.parseUnits("105", 8);

      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address, ADDR.initialAddress, ADDR.finalAddress,
          initial, final, initial,
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidAmount");

      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address, ADDR.initialAddress, ADDR.finalAddress,
          initial, final, initial - 1n,
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidAmount");

      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address, ADDR.initialAddress, ADDR.finalAddress,
          initial, final, initial + 1n,
          { value: STAKE_AMOUNT }
        )
      ).to.emit(disputeResolver, "DisputeCreated");
    });

    it("createDispute rejects an unsupported/invalid address", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address, "not-a-bech32-address", ADDR.finalAddress,
          ethers.parseUnits("3", 8), ethers.parseUnits("200", 8), ethers.parseUnits("190", 8),
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "InvalidBitcoinAddress");
    });

    it("addOracle rejects zero address and duplicates", async function () {
      await expect(disputeResolver.connect(owner).addOracle(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(disputeResolver, "InvalidOracle");
      await expect(disputeResolver.connect(owner).addOracle(owner.address)) // owner ja e oraculo
        .to.be.revertedWithCustomError(disputeResolver, "InvalidOracle");
    });

    it("removeOracle rejects non-oracle and below-quorum removal", async function () {
      await expect(disputeResolver.connect(owner).removeOracle(addr3.address))
        .to.be.revertedWithCustomError(disputeResolver, "InvalidOracle");
      await expect(disputeResolver.connect(owner).removeOracle(owner.address)) // deixaria 0 < quorum(1)
        .to.be.revertedWithCustomError(disputeResolver, "InvalidThreshold");
    });

    it("setRequiredAttestations rejects 0 and > oracleCount", async function () {
      await expect(disputeResolver.connect(owner).setRequiredAttestations(0))
        .to.be.revertedWithCustomError(disputeResolver, "InvalidThreshold");
      await expect(disputeResolver.connect(owner).setRequiredAttestations(2)) // so ha 1 oraculo
        .to.be.revertedWithCustomError(disputeResolver, "InvalidThreshold");
    });

    it("oracle admin is owner-only", async function () {
      await expect(disputeResolver.connect(claimant).addOracle(addr3.address))
        .to.be.revertedWithCustomError(disputeResolver, "OwnableUnauthorizedAccount");
    });

    it("oracle admin can rotate while escrow is active without changing the dispute snapshot", async function () {
      await disputeResolver.connect(claimant).createDispute(
        challenger.address,
        ADDR.initialAddress,
        ADDR.finalAddress,
        ethers.parseUnits("3", 8),
        ethers.parseUnits("200", 8),
        ethers.parseUnits("190", 8),
        { value: STAKE_AMOUNT }
      );
      expect(await disputeResolver.activeDisputeCount()).to.equal(1);
      await expect(disputeResolver.connect(owner).addOracle(addr3.address))
        .to.emit(disputeResolver, "OracleAdded");
      await expect(disputeResolver.connect(owner).setRequiredAttestations(2))
        .to.emit(disputeResolver, "RequiredAttestationsUpdated");

      expect(await disputeResolver.getDisputeOracleConfig(1)).to.deep.equal([1n, 1n]);
      expect(await disputeResolver.isAuthorizedOracleForDispute(1, owner.address)).to.equal(true);
      expect(await disputeResolver.isAuthorizedOracleForDispute(1, addr3.address)).to.equal(false);

      await disputeResolver.connect(claimant).createDispute(
        challenger.address,
        ADDR.initialAddress,
        ADDR.finalAddress,
        ethers.parseUnits("3", 8),
        ethers.parseUnits("200", 8),
        ethers.parseUnits("190", 8),
        { value: STAKE_AMOUNT }
      );
      expect(await disputeResolver.getDisputeOracleConfig(2)).to.deep.equal([2n, 2n]);
      expect(await disputeResolver.isAuthorizedOracleForDispute(2, addr3.address)).to.equal(true);
    });

    it("withdraw reverts for a non-existent dispute", async function () {
      await expect(disputeResolver.connect(claimant).withdraw(999))
        .to.be.revertedWithCustomError(disputeResolver, "DisputeDoesNotExist");
    });

    it("createDispute rejects identical initial/final addresses", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address, ADDR.initialAddress, ADDR.initialAddress,
          ethers.parseUnits("3", 8), ethers.parseUnits("200", 8), ethers.parseUnits("190", 8),
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "IdenticalAddresses");
    });

    it("createDispute rejects tolerance above 10% (InsufficientTolerance)", async function () {
      await expect(
        disputeResolver.connect(claimant).createDispute(
          challenger.address, ADDR.initialAddress, ADDR.finalAddress,
          ethers.parseUnits("3", 8), ethers.parseUnits("200", 8), ethers.parseUnits("100", 8), // 50% < piso
          { value: STAKE_AMOUNT }
        )
      ).to.be.revertedWithCustomError(disputeResolver, "InsufficientTolerance");
    });
  });

  describe("Invariantes e erros adicionais (P1)", function () {
    const create = (overrides = {}) => {
      const p = {
        challenger: challenger.address,
        initial: ADDR.initialAddress,
        final: ADDR.finalAddress,
        initialAmount: ethers.parseUnits("3", 8),
        finalAmount: ethers.parseUnits("200", 8),
        minFinalAmount: ethers.parseUnits("190", 8),
        value: STAKE_AMOUNT,
        ...overrides,
      };
      return disputeResolver.connect(claimant).createDispute(
        p.challenger, p.initial, p.final, p.initialAmount, p.finalAmount, p.minFinalAmount, { value: p.value }
      );
    };

    it("createDispute: initialAmount == 0 -> InvalidAmount", async function () {
      await expect(create({ initialAmount: 0n })).to.be.revertedWithCustomError(disputeResolver, "InvalidAmount");
    });
    it("createDispute: finalAmount <= initialAmount -> InvalidAmount", async function () {
      await expect(create({ finalAmount: ethers.parseUnits("3", 8) })).to.be.revertedWithCustomError(disputeResolver, "InvalidAmount");
    });
    it("createDispute: minFinalAmount > finalAmount -> InvalidAmount", async function () {
      await expect(create({ minFinalAmount: ethers.parseUnits("201", 8) })).to.be.revertedWithCustomError(disputeResolver, "InvalidAmount");
    });
    it("createDispute: finalAmount > uint64.max -> InvalidAmount (overflow de satoshis)", async function () {
      await expect(create({ finalAmount: 2n ** 64n, minFinalAmount: 2n ** 64n })).to.be.revertedWithCustomError(disputeResolver, "InvalidAmount");
    });
    it("createDispute: minFinalAmount == finalAmount (tolerancia 0) -> sucesso", async function () {
      await expect(create({ minFinalAmount: ethers.parseUnits("200", 8) })).to.emit(disputeResolver, "DisputeCreated");
    });

    it("receive(): deposito direto de ETH reverte DirectDepositNotAllowed", async function () {
      await expect(
        claimant.sendTransaction({ to: await disputeResolver.getAddress(), value: 1n })
      ).to.be.revertedWithCustomError(disputeResolver, "DirectDepositNotAllowed");
    });

    it("pause(): bloqueia createDispute e depositChallengerStake (EnforcedPause)", async function () {
      await create(); // disputa 1 em CREATED
      await disputeResolver.connect(owner).pause();
      await expect(create()).to.be.revertedWithCustomError(disputeResolver, "EnforcedPause");
      await expect(
        disputeResolver.connect(challenger).depositChallengerStake(1, { value: STAKE_AMOUNT })
      ).to.be.revertedWithCustomError(disputeResolver, "EnforcedPause");
    });
  });
});
