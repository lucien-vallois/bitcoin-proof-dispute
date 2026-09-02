import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAccount } from 'wagmi'
import { Activity, AlertTriangle, ArrowRight, Plus, Search, ShieldCheck, Wallet } from 'lucide-react'
import DisputeCard from '../components/DisputeCard'
import { useDisputeContract } from '../hooks/useContract'
import { useI18n } from '../i18n'
import { txError } from '../lib/txError'
import { supportedChain } from '../config/wagmi'

const isMissingDisputeError = (error: unknown) =>
  /DisputeDoesNotExist/i.test(error instanceof Error ? error.message : String(error))

const readErrorMessage = (error: unknown, fallback: string) => txError(error, fallback) || fallback

export default function Home() {
  const { t } = useI18n()
  const { isConnected, chain } = useAccount()
  const navigate = useNavigate()
  const { getDisputeCount, getDispute } = useDisputeContract()
  const [disputeId, setDisputeId] = useState<string>('')

  const {
    data: disputeCountResult,
    isLoading: isDisputeCountLoading,
    isError: isDisputeCountError,
    error: disputeCountError,
  } = useQuery({
    queryKey: ['disputeCount'],
    queryFn: async () => {
      if (!getDisputeCount) return 0
      const count = await getDisputeCount()
      return Number(count)
    },
    enabled: !!getDisputeCount,
  })
  const disputeCount = disputeCountResult ?? 0

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const id = disputeId.trim()
    if (/^\d+$/.test(id) && Number(id) > 0) {
      navigate(`/dispute/${id}`)
    }
  }

  const recentDisputesQuery = useQuery({
    queryKey: ['recentDisputes', disputeCount],
    queryFn: async () => {
      if (!getDispute || disputeCount === 0) return []
      const disputes = []

      for (let i = disputeCount; i > Math.max(0, disputeCount - 5); i--) {
        try {
          const dispute = await getDispute(i)
          if (dispute && dispute.claimant !== '0x0000000000000000000000000000000000000000') {
            disputes.push({ id: i, ...dispute })
          }
        } catch (error) {
          if (isMissingDisputeError(error)) continue
          throw error
        }
      }
      return disputes
    },
    enabled: !!getDispute && disputeCount > 0 && !isDisputeCountError,
  })
  const recentDisputes = recentDisputesQuery.data ?? []

  return (
    <div className="space-y-8">
      <section className="dashboard-hero p-6 sm:p-8 lg:p-10">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-end">
          <div className="max-w-3xl">
            <p className="mb-4 text-xs font-extrabold uppercase text-[#f9b44a]">
              {t('home.hero.eyebrow')}
            </p>
            <h1 className="text-4xl font-black leading-tight text-balance sm:text-5xl">
              Bitcoin Proof Dispute
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-white/78 sm:text-lg">
              {t('home.hero.copy')}
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              {isConnected ? (
                <Link to="/create" className="btn btn-accent">
                  <Plus className="h-4 w-4" />
                  {t('nav.createDispute')}
                </Link>
              ) : (
                <span className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-4 text-sm font-semibold text-white/82">
                  <Wallet className="h-4 w-4 text-[#f9b44a]" />
                  {t('home.hero.connectWallet')}
                </span>
              )}
              <a href="#recentes" className="btn border-white/15 bg-white/10 text-white hover:bg-white/15">
                {t('home.hero.viewDisputes')}
                <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          </div>

          <div className="rounded-lg border border-white/15 bg-white/[0.08] p-5">
            <div className="flex items-center justify-between gap-4 border-b border-white/12 pb-4">
              <span className="text-sm font-semibold text-white/72">{t('home.trust.label')}</span>
              <ShieldCheck className="h-5 w-5 text-[#f9b44a]" />
            </div>
            <div className="mt-5 text-2xl font-black">{t('home.trust.title')}</div>
            <p className="mt-2 text-sm leading-6 text-white/66">
              {t('home.trust.copy')}
            </p>
          </div>
        </div>
      </section>

      <form onSubmit={handleSearch} className="surface-panel grid gap-4 p-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label htmlFor="dispute-search" className="field-label mb-2 block">
            {t('home.search.label')}
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
            <input
              id="dispute-search"
              type="text"
              value={disputeId}
              onChange={(e) => setDisputeId(e.target.value)}
              placeholder={t('home.search.placeholder')}
              className="field-input pl-10"
            />
          </div>
        </div>
        <button type="submit" className="btn btn-primary sm:min-w-32">
          {t('common.search')}
        </button>
      </form>

      {(isDisputeCountError || recentDisputesQuery.isError) && (
        <div className="notice notice-error">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <div>
            <div className="font-bold">{t('home.contractReadError')}</div>
            <p className="mt-1 break-words text-sm">
              {isDisputeCountError
                ? readErrorMessage(disputeCountError, t('home.disputeCountFailure'))
                : readErrorMessage(recentDisputesQuery.error, t('home.recentFailure'))}
            </p>
          </div>
        </div>
      )}

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="metric-card">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="metric-label mb-2">{t('home.totalDisputes')}</div>
              <div className="metric-value">
                {isDisputeCountLoading ? '...' : isDisputeCountError ? t('home.metric.error') : disputeCount}
              </div>
            </div>
            <Activity className="h-5 w-5 text-[var(--bitcoin-dark)]" />
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-label mb-2">{t('home.network')}</div>
          <div className="metric-value text-2xl">{chain?.name || supportedChain.name}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label mb-2">{t('home.validation')}</div>
          <div className="metric-value text-2xl text-[var(--teal)]">M-de-N</div>
          <div className="field-hint">{t('home.validationHint')}</div>
        </div>
      </section>

      <section id="recentes" className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <p className="eyebrow">{t('home.recent.eyebrow')}</p>
            <h2 className="section-title mt-1">{t('home.recent.title')}</h2>
          </div>
          {isConnected && (
            <Link to="/create" className="btn btn-secondary">
              <Plus className="h-4 w-4" />
              {t('home.recent.new')}
            </Link>
          )}
        </div>

        {isDisputeCountError ? (
          <div className="surface-panel p-8 text-center">
            <p className="text-red-700">{t('home.recent.cannotDetermine')}</p>
          </div>
        ) : recentDisputesQuery.isLoading ? (
          <div className="surface-panel p-8 text-center muted-copy">
            {t('home.recent.loading')}
          </div>
        ) : recentDisputesQuery.isError ? (
          <div className="surface-panel p-8 text-center">
            <p className="text-red-700">{t('home.recent.cannotLoad')}</p>
          </div>
        ) : recentDisputes.length === 0 ? (
          <div className="surface-panel p-8 text-center">
            <p className="muted-copy">{t('home.recent.empty')}</p>
            {isConnected && (
              <Link to="/create" className="btn btn-primary mt-5">
                <Plus className="h-4 w-4" />
                {t('home.recent.createFirst')}
              </Link>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {recentDisputes.map((dispute: any) => (
              <DisputeCard key={dispute.id} disputeId={dispute.id} dispute={dispute} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
