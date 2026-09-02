const fs = require("fs");
const path = require("path");

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function setting(envName, flagName, fallback = undefined) {
  return process.env[envName] ?? arg(flagName, fallback);
}

function toUiInput(ethersApi, finalAmount, observedAt, signature) {
  return {
    finalAmountBtc: ethersApi.formatUnits(finalAmount, 8),
    observedAt,
    signature,
  };
}

function usage() {
  console.log(`
Usage:
  DISPUTE_ID=1 FINAL_BTC=200 npx hardhat run scripts/oracle-attest.cjs --network <network>
  DISPUTE_ID=1 FINAL_SATS=20000000000 OUTPUT_PATH=artifacts/attestations/dispute-1.json npx hardhat run scripts/oracle-attest.cjs --network <network>

Environment:
  DISPUTE_ID       Dispute id to attest.
  FINAL_BTC        Final observed BTC amount, decimal BTC (for example 200.00000000).
  FINAL_SATS       Final observed amount in satoshis.
  OBSERVED_AT      Unix timestamp. Defaults to latest block timestamp.
  SIGNER_INDEX     Local signer index to use as oracle. Defaults to 0.
  CONTRACT_ADDRESS Override deployment file contract address.
  OUTPUT_PATH      Write JSON output to a file.
  JSON_ONLY=1      Print only JSON.
`);
}

function loadDeployment(networkName, overrideAddress) {
  if (overrideAddress) return { disputeResolver: overrideAddress };
  const deploymentFile = path.join(__dirname, "..", "deployments", `${networkName}.json`);
  if (!fs.existsSync(deploymentFile)) {
    throw new Error(`Deployment file not found: ${deploymentFile}`);
  }
  return JSON.parse(fs.readFileSync(deploymentFile, "utf8"));
}

function stringify(value) {
  return JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? v.toString() : v), 2);
}

function disputeTermsHash(ethers, dispute) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "address", "bytes32", "bytes32", "uint64", "uint64", "uint64"],
      [
        dispute.claimant,
        dispute.challenger,
        ethers.keccak256(ethers.toUtf8Bytes(dispute.initialAddress)),
        ethers.keccak256(ethers.toUtf8Bytes(dispute.finalAddress)),
        dispute.initialAmount,
        dispute.finalAmount,
        dispute.minFinalAmount,
      ]
    )
  );
}

async function main() {
  if (hasFlag("help") || hasFlag("h") || process.env.SHOW_HELP === "1") {
    usage();
    return;
  }

  const disputeArg = setting("DISPUTE_ID", "dispute");
  const finalBtc = setting("FINAL_BTC", "final");
  const finalSats = setting("FINAL_SATS", "final-sats");
  const hasFinalBtc = finalBtc !== undefined && finalBtc !== "";
  const hasFinalSats = finalSats !== undefined && finalSats !== "";
  if (!disputeArg) {
    usage();
    throw new Error("Missing DISPUTE_ID");
  }
  if (hasFinalBtc === hasFinalSats) {
    usage();
    throw new Error("Set exactly one of FINAL_BTC or FINAL_SATS");
  }

  const { network: hardhatNetwork } = await import("hardhat");
  const connection = await hardhatNetwork.create();
  const { ethers } = connection;
  const networkName = connection.networkName;
  const deployment = loadDeployment(networkName, setting("CONTRACT_ADDRESS", "contract"));
  const chain = await ethers.provider.getNetwork();
  if (!ethers.isAddress(deployment.disputeResolver) || deployment.disputeResolver === ethers.ZeroAddress) {
    throw new Error("Invalid DisputeResolver address in deployment configuration.");
  }
  if (deployment.chainId !== undefined && BigInt(deployment.chainId) !== chain.chainId) {
    throw new Error(`Deployment chainId ${deployment.chainId} does not match provider chainId ${chain.chainId}.`);
  }
  if (await ethers.provider.getCode(deployment.disputeResolver) === "0x") {
    throw new Error(`No contract code found at ${deployment.disputeResolver} on chain ${chain.chainId}.`);
  }

  const signers = await ethers.getSigners();
  const signerIndex = Number(setting("SIGNER_INDEX", "signer", "0"));
  const oracle = signers[signerIndex];
  if (!oracle) throw new Error(`Signer index ${signerIndex} is not available`);

  const DisputeResolver = await ethers.getContractFactory("DisputeResolver");
  const resolver = DisputeResolver.attach(deployment.disputeResolver);

  const disputeId = BigInt(disputeArg);
  const dispute = await resolver.getDispute(disputeId);
  if (dispute.claimant === ethers.ZeroAddress) throw new Error(`Dispute ${disputeId} does not exist`);

  const finalAmount = hasFinalSats ? BigInt(finalSats) : ethers.parseUnits(finalBtc, 8);
  const latestBlock = await ethers.provider.getBlock("latest");
  const observedAt = BigInt(setting("OBSERVED_AT", "observed-at", String(latestBlock.timestamp)));
  const verifyingContract = await resolver.getAddress();
  const termsHash = disputeTermsHash(ethers, dispute);
  const maxAge = await resolver.MAX_ATTESTATION_AGE();
  const isOracle = await resolver.isAuthorizedOracleForDispute(disputeId, oracle.address);
  const [snapshotOracleCount, snapshotRequiredAttestations] =
    await resolver.getDisputeOracleConfig(disputeId);
  const blockTimestamp = BigInt(latestBlock.timestamp);
  if (!isOracle) throw new Error(`Signer ${oracle.address} is not authorized for dispute ${disputeId}`);
  if (observedAt > blockTimestamp) throw new Error("OBSERVED_AT cannot be in the future");
  const age = blockTimestamp - observedAt;
  if (age > maxAge) {
    throw new Error(`OBSERVED_AT is ${age} seconds old; maximum is ${maxAge}`);
  }

  const digest = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint256", "address", "uint256", "address", "bytes32", "uint256", "uint64"],
      [chain.chainId, verifyingContract, disputeId, dispute.claimant, termsHash, finalAmount, observedAt]
    )
  );
  const signature = await oracle.signMessage(ethers.getBytes(digest));

  const output = {
    attestation: {
      disputeId,
      subject: dispute.claimant,
      finalAmount,
      observedAt,
      signature,
    },
    uiInput: toUiInput(ethers, finalAmount, observedAt, signature),
    domain: {
      chainId: chain.chainId,
      verifyingContract,
      termsHash,
      oracle: oracle.address,
    },
    checks: {
      oracleAuthorized: isOracle,
      requiredAttestations: snapshotRequiredAttestations,
      oracleCount: snapshotOracleCount,
      maxAttestationAge: maxAge,
      ageAtLatestBlock: age,
      meetsMinimum: finalAmount >= dispute.minFinalAmount,
    },
  };

  const json = stringify(output);
  const outFile = setting("OUTPUT_PATH", "out");
  if (outFile) {
    const absolute = path.resolve(process.cwd(), outFile);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, json);
  }

  if (hasFlag("json") || process.env.JSON_ONLY === "1") {
    console.log(json);
    return;
  }

  console.log("Oracle attestation generated");
  console.log("Network:", networkName, "chainId:", chain.chainId.toString());
  console.log("Contract:", verifyingContract);
  console.log("Dispute:", disputeId.toString(), "subject:", dispute.claimant);
  console.log("Oracle:", oracle.address, isOracle ? "(authorized)" : "(NOT authorized)");
  console.log("Final amount:", finalAmount.toString(), "sats");
  console.log("Observed at:", observedAt.toString(), "age:", age.toString(), "seconds");
  if (outFile) console.log("Saved:", path.resolve(process.cwd(), outFile));
  console.log("\nJSON:");
  console.log(json);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}

module.exports = { toUiInput };
