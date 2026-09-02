/**
 * Gera fixtures locais de posse (P2WPKH: assinatura Bitcoin + pubkey + endereco derivado)
 * e uma atestacao do oraculo, compativeis com:
 *   submitProof(disputeId, initialProof, finalProof, [attestation])
 *
 * Uso:
 *   npx hardhat run --no-compile scripts/generateBitcoinProof.cjs --network localhost
 *   DISPUTE_ID=<next-id> FINAL_BTC=200 CONTRACT_ADDRESS=0x... npx hardhat run --no-compile scripts/generateBitcoinProof.cjs --network localhost
 */
const fs = require("fs");
const path = require("path");

function arg(name, fallback) {
  const envName = name.toUpperCase().replace(/-/g, "_");
  if (process.env[envName]) return process.env[envName];
  if (name === "dispute" && process.env.DISPUTE_ID) return process.env.DISPUTE_ID;
  if (name === "final" && process.env.FINAL_BTC) return process.env.FINAL_BTC;
  if (name === "contract" && process.env.CONTRACT_ADDRESS) return process.env.CONTRACT_ADDRESS;
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function loadDeployment(networkName, overrideAddress) {
  if (overrideAddress) return { disputeResolver: overrideAddress };
  const deploymentFile = path.join(__dirname, "..", "deployments", `${networkName}.json`);
  if (!fs.existsSync(deploymentFile)) {
    throw new Error(`Deployment file not found: ${deploymentFile}. Run deploy:localhost first or set CONTRACT_ADDRESS.`);
  }
  return JSON.parse(fs.readFileSync(deploymentFile, "utf8"));
}

async function main() {
  const { network: hardhatNetwork } = await import("hardhat");
  const connection = await hardhatNetwork.create();
  const { ethers } = connection;
  const { buildValidProfitProof, bindProofMessages, buildAttestation } = await import("../test/helpers/proofFixtures.js");

  const signers = await ethers.getSigners();
  const claimant = signers[Number(arg("claimant-index", "0"))];
  const oracle = signers[Number(arg("oracle-index", "0"))];
  const finalBtc = arg("final", "200");
  const initialBtc = arg("initial", "3");
  const minFinalBtc = arg("min-final", "190");
  const network = await ethers.provider.getNetwork();
  const chainOverride = arg("chain");
  if (chainOverride !== undefined && BigInt(chainOverride) !== network.chainId) {
    throw new Error(`CHAIN ${chainOverride} does not match provider chainId ${network.chainId}.`);
  }
  const chainId = network.chainId;
  const deployment = loadDeployment(connection.networkName, arg("contract"));
  const verifyingContract = deployment.disputeResolver;
  if (!ethers.isAddress(verifyingContract) || verifyingContract === ethers.ZeroAddress) {
    throw new Error("A non-zero DisputeResolver address is required.");
  }
  if (deployment.chainId !== undefined && BigInt(deployment.chainId) !== network.chainId) {
    throw new Error(`Deployment chainId ${deployment.chainId} does not match provider chainId ${network.chainId}.`);
  }
  if (await ethers.provider.getCode(verifyingContract) === "0x") {
    throw new Error(`No contract code found at ${verifyingContract} on chain ${network.chainId}.`);
  }
  const DisputeResolver = await ethers.getContractFactory("DisputeResolver");
  const resolver = DisputeResolver.attach(verifyingContract);
  const nextDisputeId = (await resolver.disputeCounter()) + 1n;
  const disputeId = BigInt(arg("dispute", String(nextDisputeId)));
  if (disputeId !== nextDisputeId) {
    throw new Error(`DISPUTE_ID ${disputeId} does not match next dispute ID ${nextDisputeId}.`);
  }
  const configuredChallenger = arg("challenger");
  if (!configuredChallenger && signers.length < 2) {
    throw new Error("CHALLENGER is required when the configured network exposes only one signer.");
  }
  const challenger = configuredChallenger ?? signers[2]?.address ?? signers[1]?.address ?? ethers.ZeroAddress;
  if (!claimant) throw new Error("Claimant signer not available");
  if (!oracle) throw new Error("Oracle signer not available");
  if (!ethers.isAddress(challenger) || challenger === ethers.ZeroAddress || challenger.toLowerCase() === claimant.address.toLowerCase()) {
    throw new Error("Challenger must be a non-zero address different from the claimant.");
  }
  if (!(await resolver.isOracle(oracle.address))) {
    throw new Error(`Signer ${oracle.address} is not an authorized oracle on ${verifyingContract}.`);
  }

  console.log("Gerador de provas (posse real P2WPKH + atestacao do oraculo)\n");

  const bundle = buildValidProfitProof();
  bindProofMessages(bundle, {
    chainId,
    verifyingContract,
    disputeId,
    claimant: claimant.address,
  });
  console.log("Endereco inicial (derivado):", bundle.initialAddress);
  console.log("Endereco final (derivado):  ", bundle.finalAddress);
  console.log("Claimant esperado:          ", claimant.address);
  console.log("Challenger esperado:        ", challenger);
  console.log("Oraculo (assina valor):     ", oracle.address);
  console.log("Valores para a UI (BTC):    ", initialBtc, finalBtc, minFinalBtc);

  const initialAmount = ethers.parseUnits(initialBtc, 8);
  const finalAmount = ethers.parseUnits(finalBtc, 8);
  const minFinalAmount = ethers.parseUnits(minFinalBtc, 8);
  const maxToleranceBps = await resolver.MAX_TOLERANCE_BPS();
  if (initialAmount <= 0n || finalAmount <= initialAmount || minFinalAmount <= initialAmount || minFinalAmount > finalAmount) {
    throw new Error("Amounts must satisfy 0 < initial < minimum <= final.");
  }
  if ((finalAmount - minFinalAmount) * 10_000n > finalAmount * maxToleranceBps) {
    throw new Error(`The minimum exceeds the contract tolerance of ${maxToleranceBps} basis points.`);
  }
  const latestBlock = await ethers.provider.getBlock("latest");
  if (!latestBlock) throw new Error("Could not read the latest block timestamp.");
  const observedAt = latestBlock.timestamp;
  const attestation = await buildAttestation(oracle, {
    chainId,
    verifyingContract,
    disputeId,
    subject: claimant.address,
    claimant: claimant.address,
    challenger,
    initialAddress: bundle.initialAddress,
    finalAddress: bundle.finalAddress,
    initialAmount,
    claimedFinalAmount: finalAmount,
    minFinalAmount,
    finalAmount,
    observedAt,
  });

  const out = {
    network: connection.networkName,
    chainId,
    verifyingContract,
    disputeId,
    claimant: claimant.address,
    initialAddress: bundle.initialAddress,
    finalAddress: bundle.finalAddress,
    challenger,
    initialAmountBtc: initialBtc,
    finalAmountBtc: finalBtc,
    minFinalAmountBtc: minFinalBtc,
    initialAmount,
    finalAmount,
    minFinalAmount,
    initialProof: bundle.initialProof,
    finalProof: bundle.finalProof,
    attestations: [attestation],
    oracle: oracle.address,
  };
  const json = JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);

  fs.writeFileSync("proofs.json", json);
  console.log("\nProvas salvas em proofs.json\n");
  console.log(json);
  console.log("\nNota: crie a disputa com EXATAMENTE estes termos e mantenha o oraculo");
  console.log(oracle.address, "autorizado ate a prova ser enviada.");
  console.log("observedAt deve ser <= block.timestamp no momento do submitProof.");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
