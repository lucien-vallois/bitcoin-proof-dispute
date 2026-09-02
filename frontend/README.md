# Bitcoin Proof Dispute Frontend

React/Vite interface for the `DisputeResolver` contract.

Users can inspect disputes, create and fund them, copy canonical Bitcoin ownership messages, submit
ownership proofs and oracle attestations, challenge proofs, finalize disputes, and withdraw credited
collateral. The app uses an injected browser wallet through wagmi/viem.

## Install

From the repository root:

```bash
npm ci
npm --prefix frontend ci
npm run compile
```

The compile command refreshes `frontend/src/abis/DisputeResolver.json`.

## Local configuration

The recommended local workflow is managed from the repository root:

```bash
# Terminal 1
npm run node

# Terminal 2
npm run deploy:localhost

# Terminal 3
npm run frontend:dev
```

`deploy:localhost` writes `frontend/.env.local` with the current contract address and chain ID.
The file is ignored by Git. Configure the browser wallet for
`http://127.0.0.1:8545`, chain ID `31337`, and currency `ETH`.

For manual configuration, copy `frontend/.env.example` to `frontend/.env.local`:

```env
VITE_DISPUTE_RESOLVER_ADDRESS=0x...
VITE_CHAIN_ID=31337
VITE_POLYGON_AMOY_RPC=https://polygon-amoy.drpc.org
```

The supported chain IDs are:

- `31337`: persistent local Hardhat node
- `80002`: Polygon Amoy testnet

The app stops at a configuration screen when the contract address is absent or invalid. Writes are
blocked when the connected wallet is on a different chain.

## Validate

```bash
npm --prefix frontend run lint
npm run frontend:build
npm run frontend:smoke
npm --prefix frontend audit --omit=dev --audit-level=moderate
```

The smoke check starts Vite on a random local port, verifies desktop/mobile rendering in Chromium,
rejects accidental Amoy RPC calls while configured for the local chain, and saves screenshots under
`artifacts/frontend-smoke`.

## Boundaries

- The frontend does not observe Bitcoin data.
- Oracle attestations are produced off-chain and submitted as contract inputs.
- Bitcoin Core/Electrum signatures must be converted to the contract's 65-byte hexadecimal compact
  signature plus `pubKeyX` and `pubKeyY` coordinates.
- Only injected wallets are supported; WalletConnect is intentionally not included.
- The contracts have not received an independent professional audit. Do not use real funds.
