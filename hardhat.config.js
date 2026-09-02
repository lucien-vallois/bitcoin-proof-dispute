// Data: 2026-06-10 | Descricao: Configuracao migrada para Hardhat 3 (ESM + plugins declarativos).
import dotenv from "dotenv";
import { defineConfig } from "hardhat/config";
import hardhatEthers from "@nomicfoundation/hardhat-ethers";
import hardhatEthersChaiMatchers from "@nomicfoundation/hardhat-ethers-chai-matchers";
import hardhatMocha from "@nomicfoundation/hardhat-mocha";
import hardhatNetworkHelpers from "@nomicfoundation/hardhat-network-helpers";

dotenv.config({ quiet: true });

const polygonAmoyAccounts = process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [];

export default defineConfig({
  plugins: [hardhatEthers, hardhatEthersChaiMatchers, hardhatMocha, hardhatNetworkHelpers],
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      evmVersion: "cancun",
      viaIR: true,
    },
  },
  networks: {
    default: {
      type: "edr-simulated",
      chainId: 31337,
      initialDate: "2026-01-01T00:00:00Z",
    },
    hardhat: {
      type: "edr-simulated",
      chainId: 31337,
      initialDate: "2026-01-01T00:00:00Z",
    },
    localhost: {
      type: "http",
      chainType: "generic",
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
    polygonAmoy: {
      type: "http",
      chainType: "generic",
      url: process.env.POLYGON_AMOY_RPC || "https://polygon-amoy.drpc.org",
      accounts: polygonAmoyAccounts,
      chainId: 80002,
    },
  },
});
