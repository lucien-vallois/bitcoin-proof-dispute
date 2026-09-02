const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { spawn, spawnSync } = require("child_process");
const { chromium } = require("playwright");
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "artifacts", "frontend-smoke");
const PORT = Number(process.env.FRONTEND_SMOKE_PORT || String(4300 + Math.floor(Math.random() * 1000)));
const HOST = "127.0.0.1";
const URL = `http://${HOST}:${PORT}`;
const RPC_URL = process.env.CHAIN_RPC_URL || "http://127.0.0.1:8545";
const TARGET_CHAIN_ID = 31337;
const FAILING_CONSOLE_TYPES = new Set(["error", "warning"]);
const PROOF_STAKE = ethers.parseEther("1");
const MIN_CHAIN_ACCOUNTS = 8;
const SETUP = {
  initialAmount: ethers.parseUnits("3", 8),
  finalAmount: ethers.parseUnits("200", 8),
  minFinalAmount: ethers.parseUnits("190", 8),
};
const e2eEvidence = [];

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isHexAddress(value) {
  return typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value);
}

function toText(value) {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function addEvidence(label, data) {
  e2eEvidence.push(`${label}: ${toText(data)}`);
}

async function waitForRpc() {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      await provider.getNetwork();
      return provider;
    } catch {
      await wait(500);
    }
  }
  throw new Error(`RPC did not become available at ${RPC_URL}`);
}

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(URL);
      if (res.ok) return;
    } catch {
      // server still starting.
    }
    await wait(500);
  }
  throw new Error(`Frontend preview did not become ready at ${URL}`);
}

function startServer(contractAddress, chainId) {
  const child = spawn(
    "npm",
    [
      "--prefix",
      "frontend",
      "run",
      "preview",
      "--",
      "--host",
      HOST,
      "--port",
      String(PORT),
      "--strictPort",
    ],
    {
      cwd: ROOT,
      shell: process.platform === "win32",
      env: {
        ...process.env,
        BROWSER: "none",
        VITE_CHAIN_ID: String(chainId),
        VITE_DISPUTE_RESOLVER_ADDRESS: contractAddress,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  child.stdout.on("data", (data) => process.stdout.write(data));
  child.stderr.on("data", (data) => process.stderr.write(data));
  return child;
}

function buildFrontend(contractAddress, chainId) {
  const result = spawnSync("npm", ["--prefix", "frontend", "run", "build"], {
    cwd: ROOT,
    shell: process.platform === "win32",
    env: {
      ...process.env,
      VITE_CHAIN_ID: String(chainId),
      VITE_DISPUTE_RESOLVER_ADDRESS: contractAddress,
    },
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error("Frontend production build failed");
}

async function stopServer(child) {
  if (!child || child.killed) return;

  if (process.platform === "win32") {
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      killer.on("close", resolve);
      killer.on("error", resolve);
    });
    return;
  }

  child.kill("SIGTERM");
}

function isIgnoredConsoleMessage(text) {
  return text.includes("ERR_CONNECTION_REFUSED");
}

async function waitForReceipt(provider, txHash, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const receipt = await provider.send("eth_getTransactionReceipt", [txHash]);
    if (receipt) {
      if (receipt.status === "0x0" || receipt.status === 0) {
        throw new Error(`Transaction reverted: ${txHash}`);
      }
      return receipt;
    }
    await wait(500);
  }
  throw new Error(`Transaction not mined in time: ${txHash}`);
}

async function sendTx(provider, tx) {
  const request = { ...tx };
  if (!request.from) {
    throw new Error("sendTx requires tx.from");
  }

  request.value = request.value ? ethers.toBeHex(request.value) : "0x0";
  request.gas = request.gas || (await provider.send("eth_estimateGas", [request]));
  request.gasPrice = request.gasPrice || (await provider.send("eth_gasPrice", []));
  request.nonce = request.nonce || (await provider.send("eth_getTransactionCount", [request.from, "pending"]));

  const txHash = await provider.send("eth_sendTransaction", [request]);
  return await waitForReceipt(provider, txHash);
}

function buildRpcSignMessage(provider, address) {
  return {
    signMessage: async (payload) => {
      const bytes = ethers.getBytes(payload);
      const digest = ethers.hexlify(bytes);
      return await provider.send("personal_sign", [digest, address]);
    },
  };
}

function loadResolverArtifact() {
  const artifactPath = path.join(ROOT, "artifacts/contracts/DisputeResolver.sol/DisputeResolver.json");
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  if (!artifact.bytecode || !artifact.abi) {
    throw new Error(`Invalid artifact at ${artifactPath}`);
  }
  return { abi: artifact.abi, bytecode: artifact.bytecode };
}

async function resolveOrDeployResolver(provider, owner) {
  const { bytecode } = loadResolverArtifact();
  const existing = (process.env.VITE_DISPUTE_RESOLVER_ADDRESS || "").trim();
  if (isHexAddress(existing)) {
    const code = await provider.getCode(existing);
    if (code && code !== "0x") {
      addEvidence("resolver", `reusing ${existing}`);
      return existing;
    }
  }

  const deployTx = {
    from: owner,
    data: bytecode,
  };
  const deployReceipt = await sendTx(provider, deployTx);
  const resolverAddress = deployReceipt.contractAddress;
  if (!resolverAddress) throw new Error("Resolver deploy did not return a contract address");
  addEvidence("resolver_deploy_tx", deployReceipt.hash || deployReceipt.transactionHash);
  addEvidence("resolver_deployed", resolverAddress);
  return resolverAddress;
}

function wireWalletInjection(contextOrPage, account, chainId) {
  return contextOrPage.addInitScript(({ rpcUrl, injectedAccount, chainId }) => {
    const rpc = async ({ method, params }) => {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || [] }),
      });
      const payload = await response.json();
      if (payload.error) {
        const message = typeof payload.error === "string"
          ? payload.error
          : (payload.error.message || JSON.stringify(payload.error));
        const err = new Error(message);
        throw err;
      }
      return payload.result;
    };

    const chainIdHex = `0x${Number(chainId).toString(16)}`;
    const listeners = new Map();
    const emit = (eventName, ...args) => {
      const handlers = listeners.get(eventName) || [];
      handlers.forEach((handler) => handler(...args));
    };
    const addListener = (eventName, handler) => {
      const handlers = listeners.get(eventName) || [];
      handlers.push(handler);
      listeners.set(eventName, handlers);
    };
    const removeListener = (eventName, handler) => {
      const handlers = listeners.get(eventName) || [];
      listeners.set(
        eventName,
        handlers.filter((entry) => entry !== handler)
      );
    };

    window.ethereum = {
      isMetaMask: true,
      isCoinbaseWallet: false,
      chainId: chainIdHex,
      selectedAddress: injectedAccount,
      request: async ({ method, params = [] }) => {
        if (method === "eth_chainId") return chainIdHex;
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [injectedAccount];
        if (method === "wallet_getPermissions") return [{ caveats: [], date: null, invoker: "", parentCapability: "eth_accounts" }];
        if (method === "wallet_requestPermissions" || method === "wallet_revokePermissions") return [];
        if (method === "wallet_switchEthereumChain") {
          const target = params?.[0]?.chainId;
          if (target && target !== chainIdHex) {
            const e = new Error("Network mismatch");
            e.code = 4902;
            throw e;
          }
          emit("chainChanged", chainIdHex);
          return null;
        }
        if (method === "eth_requestAccounts") {
          emit("accountsChanged", [injectedAccount]);
          return [injectedAccount];
        }
        return rpc({ method, params });
      },
      on: (eventName, handler) => {
        addListener(eventName, handler);
      },
      removeListener: (eventName, handler) => {
        removeListener(eventName, handler);
      },
    };
  }, {
    rpcUrl: RPC_URL,
    injectedAccount: account,
    chainId,
  });
}

function attachRuntimeMonitors(page, failures, failuresLabel) {
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("request", (request) => {
    try {
      const requestUrl = new URL(request.url());
      if (
        ["http:", "https:"].includes(requestUrl.protocol) &&
        !["127.0.0.1", "localhost"].includes(requestUrl.hostname)
      ) {
        failures.push(`${failuresLabel}: Unexpected public-network request in local mode: ${request.url()}`);
      }
    } catch {
      // ignore non-standard URLs.
    }
  });
  page.on("console", (msg) => {
    const text = msg.text();
    if (FAILING_CONSOLE_TYPES.has(msg.type()) && !isIgnoredConsoleMessage(text)) {
      failures.push(`${failuresLabel}: [${msg.type()}] ${text}`);
    }
  });
}

async function checkFailureState(failures, failuresLabel) {
  if (failures.length > 0) {
    throw new Error(`${failuresLabel}: browser runtime issues:\n${failures.join("\n")}`);
  }
}

async function checkViewport(browser, name, viewport, contractAddress) {
  const page = await browser.newPage({ viewport });
  const failures = [];
  attachRuntimeMonitors(page, failures, name);

  await page.goto(URL, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Bitcoin Proof Dispute" }).waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => {
    const text = document.body?.innerText || "";
    return /Proof\s*\+\s*Quorum|Prova\s*\+\s*Quorum|Qu\.orum/.test(text);
  }, undefined, { timeout: 10_000 });

  const bodyBox = await page.locator("body").boundingBox();
  if (!bodyBox || bodyBox.width < 300 || bodyBox.height < 400) {
    throw new Error(`${name}: invalid body layout box`);
  }

  await checkFailureState(failures, name);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const screenshot = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: screenshot, fullPage: true });
  await page.close();
  return { screenshot, contractAddress };
}

async function connectWallet(page) {
  const connect = page.getByRole("button", { name: /connect wallet|conectar carteira/i });
  if (await connect.count() === 0) {
    return;
  }

  await connect.click({ timeout: 10_000 });
  await page.getByRole("button", { name: /disconnect|desconectar/i }).waitFor({ timeout: 15_000 });
}

async function openDisputePage(browser, label, account, chainId, disputeId, viewport, failures) {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.localStorage.setItem("bitcoin-proof-dispute:locale", "en-US");
  });
  await wireWalletInjection(context, account, chainId);
  const page = await context.newPage({ viewport });
  attachRuntimeMonitors(page, failures, label);
  await page.goto(`${URL}/dispute/${disputeId}`, { waitUntil: "networkidle" });
  await connectWallet(page);
  return { context, page };
}

function buildDisputeAttestationParams(args) {
  const {
    chainId,
    resolverAddress,
    disputeId,
    claimant,
    challenger,
    bundle,
    amounts,
    finalAmount,
    observedAt,
  } = args;

  return {
    chainId,
    verifyingContract: resolverAddress,
    disputeId: BigInt(disputeId),
    subject: claimant,
    claimant,
    challenger,
    initialAddress: bundle.initialAddress,
    finalAddress: bundle.finalAddress,
    initialAmount: amounts.initialAmount,
    claimedFinalAmount: amounts.finalAmount,
    minFinalAmount: amounts.minFinalAmount,
    finalAmount: BigInt(finalAmount),
    observedAt: BigInt(observedAt),
  };
}

async function buildCounterAttestations(args) {
  const {
    provider,
    proofFactory,
    chainId,
    resolverAddress,
    disputeId,
    claimant,
    challenger,
    bundle,
    amounts,
    oracleSet,
    finalAmount,
    observedAt,
  } = args;

  const params = buildDisputeAttestationParams({
    chainId,
    resolverAddress,
    disputeId,
    claimant,
    challenger,
    bundle,
    amounts,
    finalAmount,
    observedAt,
  });
  const signers = oracleSet.map((address) => buildRpcSignMessage(provider, address));
  return proofFactory.buildAttestations(signers, params);
}

async function createFundedDispute(args) {
  const {
    readResolver,
    iface,
    provider,
    resolverAddress,
    claimant,
    challenger,
    proofFactory,
    amounts,
    stake,
  } = args;

  const current = await readResolver.disputeCounter();
  const disputeId = Number(current) + 1;

  const bundle = proofFactory.buildValidProfitProof();
  const createData = iface.encodeFunctionData("createDispute", [
    challenger,
    bundle.initialAddress,
    bundle.finalAddress,
    amounts.initialAmount,
    amounts.finalAmount,
    amounts.minFinalAmount,
  ]);

  const createReceipt = await sendTx(provider, {
    from: claimant,
    to: resolverAddress,
    data: createData,
    value: stake,
  });
  addEvidence(`dispute_${disputeId}_create_tx`, createReceipt.hash || createReceipt.transactionHash);

  const depositData = iface.encodeFunctionData("depositChallengerStake", [BigInt(disputeId)]);
  const depositReceipt = await sendTx(provider, {
    from: challenger,
    to: resolverAddress,
    data: depositData,
    value: stake,
  });
  addEvidence(`dispute_${disputeId}_deposit_tx`, depositReceipt.hash || depositReceipt.transactionHash);

  const dispute = await readResolver.getDispute(BigInt(disputeId));
  return { id: disputeId, bundle, dispute, createReceipt, depositReceipt };
}

async function submitProofWithQuorum(args) {
  const {
    provider,
    iface,
    proofFactory,
    readResolver,
    resolverAddress,
    claimant,
    challenger,
    bundle,
    amounts,
    disputeId,
    chainId,
    oracleSet,
  } = args;

  const block = await provider.getBlock("latest");
  const observedAt = Number(block.timestamp);

  const boundBundle = proofFactory.bindProofMessages(bundle, {
    chainId,
    verifyingContract: resolverAddress,
    disputeId: BigInt(disputeId),
    claimant,
  });

  const attestations = await buildCounterAttestations({
    provider,
    proofFactory,
    chainId,
    resolverAddress,
    disputeId,
    claimant,
    challenger,
    bundle: boundBundle,
    amounts,
    oracleSet,
    finalAmount: amounts.finalAmount,
    observedAt,
  });

  const submitData = iface.encodeFunctionData("submitProof", [
    BigInt(disputeId),
    boundBundle.initialProof,
    boundBundle.finalProof,
    attestations,
  ]);

  const submitReceipt = await sendTx(provider, {
    from: claimant,
    to: resolverAddress,
    data: submitData,
  });
  addEvidence(`dispute_${disputeId}_submit_proof_tx`, submitReceipt.hash || submitReceipt.transactionHash);

  const dispute = await readResolver.getDispute(BigInt(disputeId));
  return {
    observedAt,
    attestations,
    dispute,
    bundle: boundBundle,
    submitReceipt,
  };
}

async function ensureOracleAndQuorumConfig(args) {
  const {
    provider,
    readResolver,
    iface,
    owner,
    resolverAddress,
    oracleCandidates,
    requiredAttestations,
  } = args;

  const activeDisputes = Number(await readResolver.activeDisputeCount());
  if (activeDisputes > 0) {
    throw new Error(`Cannot reconfigure resolver for M-of-N while active disputes exist: ${activeDisputes}`);
  }

  const startOracleCount = Number(await readResolver.oracleCount());
  let currentOracleCount = startOracleCount;

  for (const oracle of oracleCandidates) {
    if (await readResolver.isOracle(oracle)) continue;
    if (currentOracleCount >= requiredAttestations) continue;
    const data = iface.encodeFunctionData("addOracle", [oracle]);
    const receipt = await sendTx(provider, {
      from: owner,
      to: resolverAddress,
      data,
    });
    addEvidence("oracle_add_tx", receipt.hash || receipt.transactionHash);
    currentOracleCount += 1;
  }

  if (currentOracleCount < requiredAttestations) {
    throw new Error(`Unable to guarantee required attestations: oracleCount=${currentOracleCount}, required=${requiredAttestations}`);
  }

  const currentRequired = Number(await readResolver.requiredAttestations());
  if (currentRequired !== requiredAttestations) {
    const data = iface.encodeFunctionData("setRequiredAttestations", [BigInt(requiredAttestations)]);
    const receipt = await sendTx(provider, {
      from: owner,
      to: resolverAddress,
      data,
    });
    addEvidence("oracle_required_tx", receipt.hash || receipt.transactionHash);
  }

  const finalOracleCount = Number(await readResolver.oracleCount());
  const finalRequired = Number(await readResolver.requiredAttestations());
  addEvidence("quorum.oracleCount", finalOracleCount);
  addEvidence("quorum.required", finalRequired);

  if (finalOracleCount < finalRequired || finalRequired !== requiredAttestations) {
    throw new Error(`Oracle quorum configuration mismatch: count=${finalOracleCount}, required=${finalRequired}`);
  }
}

async function advanceTime(provider, targetUnixTimestamp) {
  const latest = await provider.getBlock("latest");
  const now = Number(latest.timestamp);
  if (targetUnixTimestamp <= now) return;

  const delta = targetUnixTimestamp - now;
  await provider.send("evm_increaseTime", [delta + 2]);
  await provider.send("evm_mine", []);
}

async function validateDisputeLifecycles(browser, provider, contractAddress, chainId, readResolver, iface, proofKit) {
  const accounts = await provider.send("eth_accounts", []);
  const owner = accounts[0];
  const claimant = accounts[1];
  const challenger = accounts[2];
  const claimant2 = accounts[4];
  const challenger2 = accounts[5];
  const oracleA = accounts[6];
  const oracleB = accounts[7];

  if (!oracleB) {
    throw new Error(`Local chain must expose at least ${MIN_CHAIN_ACCOUNTS} accounts; got ${accounts.length}`);
  }

  const commonAmounts = {
    initialAmount: SETUP.initialAmount,
    finalAmount: SETUP.finalAmount,
    minFinalAmount: SETUP.minFinalAmount,
  };

  await ensureOracleAndQuorumConfig({
    provider,
    readResolver,
    iface,
    owner,
    resolverAddress: contractAddress,
    oracleCandidates: [oracleA, oracleB],
    requiredAttestations: 2,
  });

  // 1) Verify proof-deadline gate for claimant submission and challenger close path.
  const proofDispute = await createFundedDispute({
    readResolver,
    iface,
    provider,
    resolverAddress: contractAddress,
    claimant,
    challenger,
    proofFactory: proofKit,
    amounts: commonAmounts,
    stake: PROOF_STAKE,
  });

  const proofDisputeState = await readResolver.getDispute(BigInt(proofDispute.id));
  const proofDeadline = Number(proofDisputeState.deadline);
  if (proofDeadline <= 0) {
    throw new Error(`Dispute ${proofDispute.id} has no proof deadline`);
  }
  addEvidence(`dispute_${proofDispute.id}.state`, proofDisputeState.state);
  addEvidence(`dispute_${proofDispute.id}.deadline`, proofDeadline);

  const proofFailures = [];
  const proofPageContext = await openDisputePage(
    browser,
    `dispute-${proofDispute.id}-proof-deadline` ,
    claimant,
    chainId,
    proofDispute.id,
    { width: 1440, height: 1000 },
    proofFailures
  );

  try {
    const proofBtn = proofPageContext.page.getByRole("button", { name: /Submit proof|Submeter prova/i });
    await proofBtn.waitFor({ timeout: 20_000 });
    await proofPageContext.page.screenshot({ path: path.join(OUT_DIR, `dispute-${proofDispute.id}-proof-before.png`), fullPage: true });

    await advanceTime(provider, proofDeadline + 2);
    await proofPageContext.page.reload({ waitUntil: "networkidle" });
    await proofBtn.waitFor({ state: "hidden", timeout: 20_000 });
    await proofPageContext.page.screenshot({ path: path.join(OUT_DIR, `dispute-${proofDispute.id}-proof-after.png`), fullPage: true });
  } finally {
    await checkFailureState(proofFailures, `dispute-${proofDispute.id}-proof-deadline`);
    await proofPageContext.page.close();
    await proofPageContext.context.close();
  }

  const challengerCloseFailures = [];
  const closeContext = await openDisputePage(
    browser,
    `dispute-${proofDispute.id}-close` ,
    challenger,
    chainId,
    proofDispute.id,
    { width: 1440, height: 1000 },
    challengerCloseFailures
  );
  try {
    const closeBtn = closeContext.page.getByRole("button", {
      name: /Close: claimant did not prove|Encerrar: reclamante não provou|Encerrar|Close/i,
    });
    await closeBtn.waitFor({ timeout: 20_000 });
    await closeContext.page.screenshot({ path: path.join(OUT_DIR, `dispute-${proofDispute.id}-challenger-close.png`), fullPage: true });
    addEvidence(`dispute_${proofDispute.id}_close_visible`, true);
  } finally {
    await checkFailureState(challengerCloseFailures, `dispute-${proofDispute.id}-close`);
    await closeContext.page.close();
    await closeContext.context.close();
  }

  // 2) Verify challenge-form validation for M-of-N and validation-window gating.
  const challengeDispute = await createFundedDispute({
    readResolver,
    iface,
    provider,
    resolverAddress: contractAddress,
    claimant: claimant2,
    challenger: challenger2,
    proofFactory: proofKit,
    amounts: commonAmounts,
    stake: PROOF_STAKE,
  });

  const proofSubmit = await submitProofWithQuorum({
    provider,
    iface,
    proofFactory: proofKit,
    readResolver,
    resolverAddress: contractAddress,
    claimant: claimant2,
    challenger: challenger2,
    bundle: challengeDispute.bundle,
    amounts: commonAmounts,
    disputeId: challengeDispute.id,
    chainId,
    oracleSet: [owner, oracleA],
  });

  const submittedDispute = proofSubmit.dispute;
  const validationDeadline = Number(submittedDispute.validationDeadline);
  const proofObservedAt = Number(submittedDispute.proofObservedAt);
  if (validationDeadline <= 0) {
    throw new Error(`Dispute ${challengeDispute.id} has no validation deadline`);
  }
  addEvidence(`dispute_${challengeDispute.id}_validationDeadline`, validationDeadline);

  const challengeFailures = [];
  const challengeContext = await openDisputePage(
    browser,
    `dispute-${challengeDispute.id}-challenge-validation`,
    challenger2,
    chainId,
    challengeDispute.id,
    { width: 1440, height: 1000 },
    challengeFailures
  );

  try {
    const toggleChallenge = challengeContext.page.getByRole("button", { name: /Challenge proof|Contestar prova/i });
    await toggleChallenge.waitFor({ timeout: 20_000 });
    await toggleChallenge.click();

    const [counterAttestation] = await buildCounterAttestations({
      provider,
      proofFactory: proofKit,
      chainId,
      resolverAddress: contractAddress,
      disputeId: challengeDispute.id,
      claimant: claimant2,
      challenger: challenger2,
      bundle: proofSubmit.bundle,
      amounts: commonAmounts,
      oracleSet: [oracleB],
      finalAmount: ethers.parseUnits("1", 8),
      observedAt: proofObservedAt + 10,
    });

    await challengeContext.page.locator("#counter-final").fill("1");
    await challengeContext.page.locator("#counter-observed").fill(String(proofObservedAt + 10));
    await challengeContext.page.locator("#counter-signature").fill(counterAttestation.signature);
    await challengeContext.page.locator("#counter-extra").fill("");
    await challengeContext.page.getByRole("button", { name: /Send challenge|Enviar contestação/i }).click();

    const extraError = challengeContext.page.locator("#counter-extra-error");
    await extraError.waitFor({ timeout: 15_000 });
    const extraErrorText = (await extraError.textContent()) || "";
    if (!/additional|faltam|additional one\(s\)|extra\b/i.test(extraErrorText)) {
      throw new Error(`Expected M-of-N challenge validation error, got: ${extraErrorText}`);
    }
    addEvidence(`dispute_${challengeDispute.id}_challenge_extra_error`, extraErrorText);

    await challengeContext.page.screenshot({ path: path.join(OUT_DIR, `dispute-${challengeDispute.id}-challenge-validation-error.png`), fullPage: true });

    await advanceTime(provider, validationDeadline + 2);
    await challengeContext.page.reload({ waitUntil: "networkidle" });

    await toggleChallenge.waitFor({ state: "hidden", timeout: 20_000 });
    await challengeContext.page.getByRole("button", { name: /Resolve dispute|Resolver disputa/i }).waitFor({ timeout: 20_000 });
    await challengeContext.page.screenshot({ path: path.join(OUT_DIR, `dispute-${challengeDispute.id}-resolve-window.png`), fullPage: true });
  } finally {
    await checkFailureState(challengeFailures, `dispute-${challengeDispute.id}-challenge-validation`);
    await challengeContext.page.close();
    await challengeContext.context.close();
  }

  addEvidence(
    "lifecycle.path",
    `${RPC_URL} -> ${URL} -> localhost chain windows closed after proof/deadline and validation assertions`
  );
}

async function main() {
  const provider = await waitForRpc();
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== TARGET_CHAIN_ID) {
    throw new Error(`Unexpected chain id ${network.chainId}; expected ${TARGET_CHAIN_ID} on localhost.`);
  }

  const accounts = await provider.send("eth_accounts", []);
  if (accounts.length < MIN_CHAIN_ACCOUNTS) {
    throw new Error(`Local chain must expose at least ${MIN_CHAIN_ACCOUNTS} accounts via eth_accounts, got ${accounts.length}`);
  }

  const { abi } = loadResolverArtifact();
  const iface = new ethers.Interface(abi);
  const proofKit = await import(pathToFileURL(path.join(ROOT, "test/helpers/proofFixtures.js")).href);

  const resolverAddress = await resolveOrDeployResolver(provider, accounts[0]);
  const readResolver = new ethers.Contract(resolverAddress, abi, provider);

  await provider.send("evm_setAutomine", [true]).catch(() => {});

  buildFrontend(resolverAddress, TARGET_CHAIN_ID);
  const server = startServer(resolverAddress, TARGET_CHAIN_ID);
  let browser;
  try {
    await waitForServer();
    browser = await chromium.launch();

    const results = [];
    results.push(await checkViewport(browser, "desktop", { width: 1440, height: 1000 }, resolverAddress));
    results.push(await checkViewport(browser, "mobile", { width: 390, height: 844 }, resolverAddress));

    await validateDisputeLifecycles(browser, provider, resolverAddress, Number(network.chainId), readResolver, iface, proofKit);

    console.log(`\nFrontend smoke OK`);
    for (const result of results) {
      console.log("Screenshot:", result.screenshot);
      console.log("Contract:", result.contractAddress);
    }

    console.log("\nLifecycle evidence:");
    for (const item of e2eEvidence) {
      console.log(`- ${item}`);
    }
  } finally {
    if (browser) await browser.close();
    await stopServer(server);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  console.error("If Chromium is missing, run: npx playwright install chromium");
  console.error("Run command (local-only): npm run frontend:smoke");
  process.exit(1);
});
