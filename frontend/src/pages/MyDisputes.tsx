import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAccount } from 'wagmi'
import { AlertCircle, Plus } from 'lucide-react'
import DisputeCard from '../components/DisputeCard'
import { useDisputeContract } from '../hooks/useContract'
import { useI18n } from '../i18n'
import { txError } from '../lib/txError'

const PAGE_SIZE = 12

export default function MyDisputes() {
  const { t } = useI18n()
  const { address, isConnected } = useAccount()
  const { getUserDisputeCount, getUserDisputes, getDispute } = useDisputeContract()
  const [page, setPage] = useState(0)

  useEffect(() => setPage(0), [address])

  const disputeCountQuery = useQuery({
    queryKey: ['userDisputeCount', address],
    queryFn: () => getUserDisputeCount(address!),
    enabled: !!address,
  })
  const totalCount = Number(disputeCountQuery.data ?? 0n)
  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))

  useEffect(() => {
    if (page >= pageCount) setPage(pageCount - 1)
  }, [page, pageCount])

  const disputeIdsQuery = useQuery({
    queryKey: ['userDisputes', address, page],
    queryFn: async () => {
      if (!address) return []
      const ids = await getUserDisputes(address, page * PAGE_SIZE, PAGE_SIZE)
      return ids.map(id => Number(id))
    },
    enabled: !!address && disputeCountQuery.isSuccess && totalCount > 0,
  })
  const disputeIds = disputeIdsQuery.data ?? []

  const disputesQuery = useQuery({
    queryKey: ['userDisputesData', disputeIds],
    queryFn: async () => {
      if (!getDispute || disputeIds.length === 0) return []
      return Promise.all(disputeIds.map(async (id) => ({ id, ...await getDispute(id) })))
    },
    enabled: disputeIds.length > 0 && !!getDispute,
  })
  const disputes = disputesQuery.data ?? []

  if (!isConnected) {
    return (
      <div className="surface-panel mx-auto max-w-2xl p-8 text-center">
        <AlertCircle className="mx-auto mb-4 h-12 w-12 text-amber-600" />
        <h2 className="mb-3 text-2xl font-bold text-[var(--ink-strong)]">{t('common.walletNotConnected.title')}</h2>
        <p className="muted-copy">{t('common.walletNotConnected.myDisputes')}</p>
      </div>
    )
  }

  if (disputeCountQuery.isLoading || disputeIdsQuery.isLoading || disputesQuery.isLoading) {
    return (
      <div className="py-12 text-center">
        <div className="mx-auto h-12 w-12 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-[var(--bitcoin)]"></div>
        <p className="mt-4 muted-copy">{t('my.loading')}</p>
      </div>
    )
  }

  if (disputeCountQuery.isError || disputeIdsQuery.isError || disputesQuery.isError) {
    const error = disputeCountQuery.error ?? disputeIdsQuery.error ?? disputesQuery.error
    return (
      <div className="notice notice-error">
        <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
        <p>{txError(error, t('my.loadError'))}</p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="eyebrow">{t('my.eyebrow')}</p>
          <h1 className="mt-1 text-3xl font-black text-[var(--ink-strong)]">{t('my.title')}</h1>
          <p className="mt-2 muted-copy">{t('my.subtitle')}</p>
        </div>
        <Link to="/create" className="btn btn-primary">
          <Plus className="h-4 w-4" />
          {t('nav.createDispute')}
        </Link>
      </header>

      {totalCount > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-4">
          <div className="metric-card">
            <div className="metric-label mb-2">{t('my.total')}</div>
            <div className="metric-value">{totalCount}</div>
          </div>
          <p className="text-sm muted-copy">{t('my.page', page + 1, pageCount)}</p>
        </section>
      )}

      {totalCount === 0 ? (
        <div className="surface-panel p-8 text-center">
          <p className="muted-copy">{t('my.empty')}</p>
          <Link to="/create" className="btn btn-primary mt-5">
            <Plus className="h-4 w-4" />
            {t('my.createFirst')}
          </Link>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {disputes.map((dispute: any) => (
              <DisputeCard key={dispute.id} disputeId={dispute.id} dispute={dispute} />
            ))}
          </div>
          {pageCount > 1 && (
            <nav className="flex items-center justify-center gap-3" aria-label={t('my.pagination')}>
              <button type="button" className="btn btn-secondary" disabled={page === 0}
                onClick={() => setPage(current => Math.max(0, current - 1))}>
                {t('my.previous')}
              </button>
              <span className="text-sm muted-copy">{t('my.page', page + 1, pageCount)}</span>
              <button type="button" className="btn btn-secondary" disabled={page + 1 >= pageCount}
                onClick={() => setPage(current => Math.min(pageCount - 1, current + 1))}>
                {t('my.next')}
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  )
}
