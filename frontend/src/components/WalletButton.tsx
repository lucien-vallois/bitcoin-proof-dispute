import { useAccount, useConnect, useConnectors, useDisconnect } from 'wagmi'
import { LogOut, Wallet } from 'lucide-react'
import { SUPPORTED_CHAIN_ID } from '../config/wagmi'
import { useI18n } from '../i18n'

function shortAddress(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

export default function WalletButton() {
  const { t } = useI18n()
  const { address, chain, isConnected } = useAccount()
  const connectors = useConnectors()
  const { mutate: connect, isPending, error } = useConnect()
  const { mutate: disconnect, isPending: isDisconnecting } = useDisconnect()
  const connector = connectors[0]

  if (isConnected && address) {
    const wrongNetwork = chain?.id !== SUPPORTED_CHAIN_ID

    return (
      <div className="flex items-center gap-2">
        <div className={`hidden sm:flex flex-col px-3 py-1.5 rounded-lg border text-xs ${
          wrongNetwork
            ? 'border-amber-300 bg-amber-50 text-amber-900'
            : 'border-[var(--border)] bg-white/70 text-[var(--ink)]'
        }`}>
          <span className="font-medium">{wrongNetwork ? t('wallet.wrongNetwork') : chain?.name ?? t('wallet.connectedNetwork')}</span>
          <span className="font-mono text-[var(--muted)]">{shortAddress(address)}</span>
        </div>
        <button
          type="button"
          onClick={() => disconnect()}
          disabled={isDisconnecting}
          className="btn btn-secondary"
        >
          <LogOut className="h-4 w-4" />
          {isDisconnecting ? t('wallet.disconnecting') : t('wallet.disconnect')}
        </button>
      </div>
    )
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => connector && connect({ connector, chainId: SUPPORTED_CHAIN_ID })}
        disabled={!connector || isPending}
        className="btn btn-primary"
      >
        <Wallet className="h-4 w-4" />
        {isPending ? t('wallet.connecting') : t('wallet.connect')}
      </button>
      {error ? (
        <p className="absolute right-0 z-50 mt-2 w-64 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 shadow-xl">
          {error.message}
        </p>
      ) : null}
    </div>
  )
}
