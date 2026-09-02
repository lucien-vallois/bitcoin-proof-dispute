const fs = require("fs");
const path = require("path");

const STATE = ["CREATED", "FUNDED", "PROOF_SUBMITTED", "RESOLVED", "CANCELLED"];
const PROOF = ["NONE", "VALID", "INVALID"];

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function usage() {
  console.log(`
Usage:
  npx hardhat run scripts/monitor-disputes.cjs --network <network>
  INCLUDE_ALL=1 npx hardhat run scripts/monitor-disputes.cjs --network <network>

Environment:
  CONTRACT_ADDRESS  Override deployment file contract address.
  INCLUDE_ALL=1     Include terminal RESOLVED/CANCELLED disputes.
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

function formatTs(ts) {
  const n = Number(ts);
  if (!n) return "-";
  return `${new Date(n * 1000).toISOString()} (${n})`;
}

function actionHint(dispute, now, setupPeriod) {
  const state = Number(dispute.state);
  if (state === 0 && now >= dispute.createdAt + setupPeriod) {
    return "refundIfUnfunded available: challenger missed funding deadline";
  }
  if (state === 1 && dispute.deadline > 0n && now > dispute.deadline) {
    return "cancelDispute available: claimant missed proof deadline";
  }
  if (state === 2 && dispute.validationDeadline > 0n && now > dispute.validationDeadline) {
    return "resolve available: validation window ended";
  }
  if (state === 1) return "awaiting claimant proof";
  if (state === 2) return "validation/challenge window open";
  if (state === 0) return "awaiting challenger stake";
  return "terminal";
}

async function main() {
  if (hasFlag("help") || hasFlag("h") || process.env.SHOW_HELP === "1") {
    usage();
    return;
  }

  const { network: hardhatNetwork } = await import("hardhat");
  const connection = await hardhatNetwork.create();
  const { ethers } = connection;
  const deployment = loadDeployment(connection.networkName, process.env.CONTRACT_ADDRESS ?? arg("contract"));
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

  const contract = await ethers.getContractAt("DisputeResolver", deployment.disputeResolver);
  const latest = await ethers.provider.getBlock("latest");
  const now = BigInt(latest.timestamp);
  const count = await contract.disputeCounter();
  const setupPeriod = await contract.SETUP_PERIOD();
  const includeAll = process.env.INCLUDE_ALL === "1";

  console.log("Dispute monitor");
  console.log("Network:", connection.networkName);
  console.log("Contract:", await contract.getAddress());
  console.log("Latest block time:", formatTs(now));
  console.log("Dispute count:", count.toString());
  console.log("");

  let shown = 0;
  for (let id = 1n; id <= count; id++) {
    const dispute = await contract.getDispute(id);
    const state = Number(dispute.state);
    const active = state === 0 || state === 1 || state === 2;
    if (!includeAll && !active) continue;

    shown++;
    console.log(`#${id} ${STATE[state]} proof=${PROOF[Number(dispute.proofStatus)]}`);
    console.log("  claimant:  ", dispute.claimant);
    console.log("  challenger:", dispute.challenger);
    console.log("  stake:     ", ethers.formatEther(dispute.claimantStake), "+", ethers.formatEther(dispute.challengerStake));
    console.log("  deadline:  ", formatTs(dispute.deadline));
    console.log("  validation:", formatTs(dispute.validationDeadline));
    console.log("  action:    ", actionHint(dispute, now, setupPeriod));
    console.log("");
  }

  if (shown === 0) {
    console.log(includeAll ? "No disputes found." : "No non-terminal CREATED/FUNDED/PROOF_SUBMITTED disputes found. Set INCLUDE_ALL=1 to include terminal disputes.");
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
