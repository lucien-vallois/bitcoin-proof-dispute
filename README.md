# Bitcoin Proof Dispute

![Status](https://img.shields.io/badge/status-local--ready-0f766e)
![Solidity](https://img.shields.io/badge/solidity-0.8.24-363636)
![Hardhat](https://img.shields.io/badge/hardhat-3.x-f5c542)
![Frontend](https://img.shields.io/badge/frontend-React%20%2B%20wagmi-2563eb)
![License](https://img.shields.io/badge/license-MIT-black)

A local-first P2P escrow implementation for disputes about Bitcoin profit claims.

The EVM contract holds matched collateral, verifies control of committed Bitcoin addresses through
Bitcoin Signed Message signatures, and resolves disputes from an M-of-N quorum of oracle
attestations about the final Bitcoin amount. The repository includes contracts, tests, operational
CLI tools, and a bilingual React interface.

> **Security boundary:** this code has not received an independent professional audit. Do not use it
> with real funds. The contracts do not verify Bitcoin headers, proof-of-work, UTXOs, or SPV proofs;
> final balance observations depend on authorized off-chain oracles.

## Prerequisites

- Git
- Node.js `22.13+` (the repository pins Node `22.20.0` in `.nvmrc`)
- npm `10.x` (the repository pins `npm@10.9.8`)
- An injected browser wallet only if you want to use the frontend

## Install and verify

```bash
git clone https://github.com/lucien-vallois/bitcoin-proof-dispute.git
cd bitcoin-proof-dispute
npm ci
npm --prefix frontend ci
npm run check
```

`npm run check` compiles the contracts, refreshes the frontend ABI, runs all contract tests, lints
the Solidity and TypeScript code, and builds the frontend. The integration suite exercises the full
contract lifecycle on an isolated Hardhat chain:

```bash
npm test -- test/integration/DisputeFlow.e2e.test.js
```

## Run the complete local stack

Use three terminals from the repository root.

Terminal 1 — start the persistent local chain:

```bash
npm run node
```

Terminal 2 — compile and launch a fresh `DisputeResolver` on that local chain:

```bash
npm run compile
npm run deploy:localhost
```

`deploy:localhost` writes ignored local files at `deployments/localhost.json` and
`frontend/.env.local`. It does not publish anything to or contact a public blockchain.

Terminal 3 — start the interface:

```bash
npm run frontend:dev
```

Open [http://localhost:3000](http://localhost:3000). Configure the wallet with:

- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency symbol: `ETH`

For local testing only, import the distinct `claimant` and `challenger` development accounts shown
by the proof helper and printed by `npm run node`, switching the wallet between the two roles. Never
use those public development keys on any live network.

## Contract flow

1. The claimant creates a dispute and locks collateral.
2. The challenger locks the exact same amount before the setup deadline.
3. The claimant signs both canonical messages returned by
   `ownershipMessage(disputeId, initial)` with the corresponding Bitcoin keys.
4. Authorized oracles attest to the observed final amount.
5. The claimant submits the two ownership proofs and an oracle quorum.
6. The challenger may submit a fresher contradictory quorum during the challenge window.
7. Anyone may finalize after the deadline; the credited winner calls `withdraw`.

The local proof helper creates disposable Bitcoin identities for development:

```bash
npm run proof:generate
```

It reads the local contract address, uses the next dispute ID, and writes `proofs.json`. Create the
dispute from the `claimant`, `challenger`, address, and `*AmountBtc` fields; the unsuffixed amount
fields are the same values in satoshis for contract calls. It is not a wallet integration and must
not be used as an oracle source.

## Trust model

### Enforced on-chain

- Matched claimant and challenger collateral.
- Pull-payment withdrawals with CEI and `ReentrancyGuard`.
- No owner withdrawal path for participant funds.
- Bitcoin address-to-public-key binding for supported address types.
- Canonical, dispute-specific Bitcoin ownership messages.
- Distinct, authorized M-of-N oracle signatures bound to chain, contract, dispute, claimant, terms,
  observed amount, and timestamp.
- Funding, proof, attestation freshness, challenge, and resolution deadlines.

### Off-chain responsibilities

- Observe Bitcoin data correctly and consistently.
- Protect, rotate, and recover oracle keys.
- Operate independent oracle infrastructure, monitoring, and incident response.
- Deliver contract-ready Bitcoin signatures and public-key coordinates.

This repository provides local oracle/admin/monitor CLIs, but no hosted oracle network.

## Supported Bitcoin proofs

- P2WPKH (`bc1q...`)
- P2PKH (`1...`), compressed or uncompressed public keys
- P2SH-P2WPKH (`3...`)

P2TR/Taproot (`bc1p...`) and Schnorr signatures are not supported.
Address parsing is mainnet-format only; Bitcoin testnet/regtest prefixes such as `tb1`, `m`, `n`,
and `2` are rejected even when the EVM contract is running locally or on Amoy.

## Useful commands

```bash
# Contracts and generated ABI
npm run compile
npm test
npm run test:coverage
npm run gas:snapshot
npm run lint

# Frontend
npm --prefix frontend run lint
npm run frontend:build
npm run frontend:smoke

# Dependency checks
npm audit --omit=dev --audit-level=moderate
npm --prefix frontend audit --omit=dev --audit-level=moderate
```

With a local node and contract running:

```powershell
$env:ORACLE_ACTION="list"
npm run oracle:admin
Remove-Item Env:ORACLE_ACTION

npm run monitor
```

## Optional Polygon Amoy configuration

Polygon Amoy support is included for operators who choose to use a public testnet; it is not needed
for installation, tests, or local use.

Operational commands without a suffix are pinned to `localhost`. The explicit public-testnet
variants are `proof:generate:amoy`, `oracle:attest:amoy`, `oracle:admin:amoy`, and `monitor:amoy`.
They are never called by the local setup or validation commands.

```bash
cp .env.example .env
# Set PRIVATE_KEY to a testnet-only key, then:
npm run deploy:amoy
```

After any public-testnet launch, explicitly configure oracle membership/quorum and set
`frontend/.env.local` with the resulting contract address, `VITE_CHAIN_ID=80002`, and
`VITE_POLYGON_AMOY_RPC=https://polygon-amoy.drpc.org`. Mainnet is not a supported target.
`proof:generate:amoy` also requires `CHALLENGER` to be a non-zero address different from the
account represented by `PRIVATE_KEY`.

## Documentation

- [Architecture](./docs/ARCHITECTURE.md)
- [Contract API](./docs/API.md)
- [User guide](./docs/USER_GUIDE.md)
- [Complete setup](./docs/SETUP_COMPLETO.md)
- [Internal security review history](./docs/AUDIT_REPORT.md)
- [Production-readiness gaps](./docs/TODO_PRODUCAO.md)

## Project layout

```text
contracts/          Solidity contracts and libraries
scripts/            Local deployment, proof, oracle, admin, and monitoring tools
test/               Unit, adversarial, and end-to-end contract tests
frontend/           React/Vite interface
docs/               API, architecture, setup, security, and operational notes
```

## License

MIT. See [LICENSE](./LICENSE).
