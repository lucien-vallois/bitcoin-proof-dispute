const fs = require("fs");
const path = require("path");

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function setting(envName, flagName, fallback = undefined) {
  return process.env[envName] ?? arg(flagName, fallback);
}

function usage() {
  console.log(`
Usage:
  ORACLE_ACTION=list npx hardhat run scripts/oracle-admin.cjs --network <network>
  ORACLE_ACTION=add ORACLE_ADDRESS=0x... npx hardhat run scripts/oracle-admin.cjs --network <network>
  ORACLE_ACTION=remove ORACLE_ADDRESS=0x... npx hardhat run scripts/oracle-admin.cjs --network <network>
  ORACLE_ACTION=set-quorum REQUIRED_ATTESTATIONS=2 npx hardhat run scripts/oracle-admin.cjs --network <network>

Environment:
  ORACLE_ACTION          list | add | remove | set-quorum
  ORACLE_ADDRESS         Address for add/remove.
  REQUIRED_ATTESTATIONS  New quorum for set-quorum.
  SIGNER_INDEX           Local signer index for admin txs. Defaults to 0.
  CONTRACT_ADDRESS       Override deployment file contract address.
  DEPLOYMENT_BLOCK       Required with CONTRACT_ADDRESS; first block to scan for oracle events.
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

function deploymentBlockOf(deployment) {
  const raw = process.env.DEPLOYMENT_BLOCK ?? deployment.deploymentBlock;
  if (raw === undefined || !/^\d+$/.test(String(raw))) {
    throw new Error("Missing deploymentBlock in deployment file. Set DEPLOYMENT_BLOCK when using CONTRACT_ADDRESS or a legacy file.");
  }
  return Number(raw);
}

async function currentOracleSet(contract, fromBlock) {
  const provider = contract.runner.provider ?? contract.runner;
  const latestBlock = await provider.getBlockNumber();
  if (fromBlock > latestBlock) throw new Error(`DEPLOYMENT_BLOCK ${fromBlock} is after latest block ${latestBlock}`);
  const events = [];
  for (let start = fromBlock; start <= latestBlock; start += 10_000) {
    const end = Math.min(start + 9_999, latestBlock);
    const [added, removed] = await Promise.all([
      contract.queryFilter(contract.filters.OracleAdded(), start, end),
      contract.queryFilter(contract.filters.OracleRemoved(), start, end),
    ]);
    events.push(...added, ...removed);
  }
  events.sort((a, b) => (
    a.blockNumber === b.blockNumber ? a.index - b.index : a.blockNumber - b.blockNumber
  ));
  const set = new Set();
  for (const event of events) {
    const oracle = event.args[0];
    if (event.fragment.name === "OracleAdded") set.add(oracle);
    if (event.fragment.name === "OracleRemoved") set.delete(oracle);
  }
  return [...set];
}

async function printStatus(contract, fromBlock) {
  const [owner, oracleCount, required, active, oracles] = await Promise.all([
    contract.owner(),
    contract.oracleCount(),
    contract.requiredAttestations(),
    contract.activeDisputeCount(),
    currentOracleSet(contract, fromBlock),
  ]);
  console.log("Owner:", owner);
  console.log("Oracle count:", oracleCount.toString());
  console.log("Required attestations:", required.toString());
  console.log("Non-terminal disputes (CREATED/FUNDED/PROOF_SUBMITTED):", active.toString());
  console.log("Oracles:");
  for (const oracle of oracles) console.log(" -", oracle);
}

async function main() {
  const action = process.env.SHOW_HELP === "1" ? "help" : (process.env.ORACLE_ACTION || process.argv[2] || "help");
  if (action === "help" || action === "-h" || action === "--help") {
    usage();
    return;
  }

  const { network: hardhatNetwork } = await import("hardhat");
  const connection = await hardhatNetwork.create();
  const { ethers } = connection;
  const deployment = loadDeployment(connection.networkName, setting("CONTRACT_ADDRESS", "contract"));
  const deploymentBlock = deploymentBlockOf(deployment);
  const network = await ethers.provider.getNetwork();
  if (!ethers.isAddress(deployment.disputeResolver) || deployment.disputeResolver === ethers.ZeroAddress) {
    throw new Error("Invalid DisputeResolver address in deployment configuration.");
  }
  if (deployment.chainId !== undefined && BigInt(deployment.chainId) !== network.chainId) {
    throw new Error(`Deployment chainId ${deployment.chainId} does not match provider chainId ${network.chainId}.`);
  }
  if (await ethers.provider.getCode(deployment.disputeResolver) === "0x") {
    throw new Error(`No contract code found at ${deployment.disputeResolver} on chain ${network.chainId}.`);
  }
  const readContract = await ethers.getContractAt("DisputeResolver", deployment.disputeResolver);

  if (action === "list") {
    await printStatus(readContract, deploymentBlock);
    return;
  }

  const signers = await ethers.getSigners();
  const signerIndex = Number(setting("SIGNER_INDEX", "signer", "0"));
  const admin = signers[signerIndex];
  if (!admin) throw new Error(`Signer index ${signerIndex} is not available`);

  const contract = await ethers.getContractAt("DisputeResolver", deployment.disputeResolver, admin);

  if (action === "add") {
    const address = process.env.ORACLE_ADDRESS || process.argv[3];
    if (!ethers.isAddress(address)) throw new Error("Usage: add <address>");
    const tx = await contract.addOracle(address);
    console.log("Transaction:", tx.hash);
    await tx.wait();
    console.log("Oracle added:", address);
  } else if (action === "remove") {
    const address = process.env.ORACLE_ADDRESS || process.argv[3];
    if (!ethers.isAddress(address)) throw new Error("Usage: remove <address>");
    const tx = await contract.removeOracle(address);
    console.log("Transaction:", tx.hash);
    await tx.wait();
    console.log("Oracle removed:", address);
  } else if (action === "set-quorum") {
    const required = process.env.REQUIRED_ATTESTATIONS || process.argv[3];
    if (!required || !/^\d+$/.test(required)) throw new Error("Usage: set-quorum <required>");
    const tx = await contract.setRequiredAttestations(BigInt(required));
    console.log("Transaction:", tx.hash);
    await tx.wait();
    console.log("Required attestations set:", required);
  } else {
    usage();
    throw new Error(`Unknown action: ${action}`);
  }

  console.log("");
  await printStatus(contract, deploymentBlock);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
