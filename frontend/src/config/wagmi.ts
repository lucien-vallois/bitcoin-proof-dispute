import { createConfig, http } from 'wagmi'
import { injected } from 'wagmi/connectors'
import { polygonAmoy } from 'wagmi/chains'
import { isAddress, zeroAddress } from 'viem'

export const hardhatLocal = {
  id: 31337,
  name: 'Hardhat Local',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['http://127.0.0.1:8545'] },
  },
} as const

// Endereco do contrato (preenchido via .env.local; ver frontend/.env.example).
export const DISPUTE_RESOLVER_ADDRESS = import.meta.env.VITE_DISPUTE_RESOLVER_ADDRESS || ''

// A distribuicao suporta o Hardhat local e a testnet Polygon Amoy.
export const SUPPORTED_CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID ?? hardhatLocal.id)
if (SUPPORTED_CHAIN_ID !== hardhatLocal.id && SUPPORTED_CHAIN_ID !== polygonAmoy.id) {
  throw new Error(`Unsupported VITE_CHAIN_ID: ${SUPPORTED_CHAIN_ID}. Use 31337 or 80002.`)
}

// true somente quando o endereco do contrato esta configurado e e valido.
export const isContractConfigured =
  isAddress(DISPUTE_RESOLVER_ADDRESS) && DISPUTE_RESOLVER_ADDRESS !== zeroAddress

export const supportedChain = SUPPORTED_CHAIN_ID === hardhatLocal.id ? hardhatLocal : polygonAmoy
export const supportedChains = [supportedChain] as const
export const NATIVE_CURRENCY_SYMBOL = supportedChain.nativeCurrency.symbol
const polygonAmoyRpcUrl = import.meta.env.VITE_POLYGON_AMOY_RPC || 'https://polygon-amoy.drpc.org'

export const config = createConfig({
  chains: supportedChains,
  connectors: [injected()],
  transports: {
    [hardhatLocal.id]: http(hardhatLocal.rpcUrls.default.http[0]),
    [polygonAmoy.id]: http(polygonAmoyRpcUrl),
  },
  ssr: false,
})
