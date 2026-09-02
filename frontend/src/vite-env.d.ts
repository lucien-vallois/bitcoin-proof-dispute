/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DISPUTE_RESOLVER_ADDRESS: string
  readonly VITE_CHAIN_ID: string
  readonly VITE_POLYGON_AMOY_RPC: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
