import { Link } from 'react-router-dom'
import { formatEther } from 'viem'
import { ArrowUpRight, Clock, DollarSign, ShieldCheck, Users } from 'lucide-react'
import { stateName, stateColor, proofStatusName } from '../lib/dispute'
import { NATIVE_CURRENCY_SYMBOL } from '../config/wagmi'
import { useI18n } from '../i18n'

interface DisputeCardProps {
  disputeId: number | string
  dispute: any
}

export default function DisputeCard({ disputeId, dispute }: DisputeCardProps) {
  const { formatDate, t } = useI18n()

  return (
    <Link to={`/dispute/${disputeId}`} className="group block h-full">
      <div className="surface-card flex h-full flex-col p-5 transition duration-200 group-hover:-translate-y-0.5 group-hover:border-[var(--border-strong)] group-hover:shadow-md">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <span className="metric-label">{t('card.dispute')}</span>
            <div className="mt-1 flex items-center gap-2 text-lg font-bold text-[var(--ink-strong)]">
              #{disputeId}
              <ArrowUpRight className="h-4 w-4 text-[var(--muted)] transition group-hover:text-[var(--bitcoin-dark)]" />
            </div>
          </div>
          <span className={`status-pill ${stateColor(Number(dispute.state))}`}>
            {stateName(Number(dispute.state), t)}
          </span>
        </div>

        <div className="space-y-3 text-sm">
          <div className="flex items-center gap-2 text-[var(--muted-strong)]">
            <Users className="w-4 h-4 text-[var(--bitcoin-dark)]" />
            <span className="text-sm">
              {t('card.claimant')} {dispute.claimant?.slice(0, 6)}...{dispute.claimant?.slice(-4)}
            </span>
          </div>

          <div className="flex items-center gap-2 text-[var(--muted-strong)]">
            <DollarSign className="w-4 h-4 text-[var(--bitcoin-dark)]" />
            <span className="text-sm">
              {t('card.guarantees')} {formatEther(dispute.claimantStake || 0n)} + {formatEther(dispute.challengerStake || 0n)} {NATIVE_CURRENCY_SYMBOL}
            </span>
          </div>

          {dispute.deadline && Number(dispute.deadline) > 0 && (
            <div className="flex items-center gap-2 text-[var(--muted-strong)]">
              <Clock className="w-4 h-4 text-[var(--bitcoin-dark)]" />
              <span className="text-sm">
                {t('card.deadline')} {formatDate(new Date(Number(dispute.deadline) * 1000))}
              </span>
            </div>
          )}

          <div className="mt-auto border-t border-[var(--border)] pt-3">
            <span className="flex items-center gap-2 text-xs text-[var(--muted)]">
              <ShieldCheck className="h-4 w-4" />
              {t('card.proof')} <span className="font-semibold text-[var(--ink)]">{proofStatusName(Number(dispute.proofStatus), t)}</span>
            </span>
          </div>
        </div>
      </div>
    </Link>
  )
}
