import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatEther, formatUnits, isAddress, parseUnits } from 'viem'
import { useAccount, useChainId, usePublicClient, useSwitchChain } from 'wagmi'
import { AlertTriangle, ArrowLeft, CheckCircle, Clock, ShieldCheck, XCircle } from 'lucide-react'
import ProofSubmissionForm from '../components/ProofSubmissionForm'
import { NATIVE_CURRENCY_SYMBOL, SUPPORTED_CHAIN_ID } from '../config/wagmi'
import { useDisputeContract } from '../hooks/useContract'
import { useI18n } from '../i18n'
import { parseNonNegativeBtcAmount } from '../lib/bitcoinAmount'
import { DisputeState, ProofStatus, proofStatusName, stateColor, stateName } from '../lib/dispute'
import { waitForSuccessfulReceipt } from '../lib/transactionReceipt'
import { txError } from '../lib/txError'
import { confirmDialog, toast } from '../store/toast'

const SETUP_PERIOD = 3 * 24 * 60 * 60
const MAX_ATTESTATION_AGE = 24 * 60 * 60
const isValidSignature = (sig: string) => /^0x[0-9a-fA-F]{130}$/.test(sig.trim())
const isUintString = (value: unknown) => /^\d+$/.test(String(value))
const isMissingDisputeError = (error: unknown) =>
  /DisputeDoesNotExist/i.test(error instanceof Error ? error.message : String(error))

const readErrorMessage = (error: unknown, fallback: string) => {
  const msg = txError(error, fallback)
  return msg || fallback
}

const shortAddress = (value?: string) => (
  value ? `${value.slice(0, 6)}...${value.slice(-4)}` : '-'
)

const formatBtc = (value: bigint | number | undefined) => `${formatUnits(BigInt(value ?? 0n), 8)} BTC`

export default function DisputeDetail() {
  const { formatDateTime, t } = useI18n()
  const { id } = useParams<{ id: string }>()
  const parsedId = id && /^\d+$/.test(id) && Number(id) > 0 ? Number(id) : null

  const { address, isConnected } = useAccount()
  const chainId = useChainId()
  const publicClient = usePublicClient()
  const { switchChain } = useSwitchChain()
  const wrongNetwork = isConnected && chainId !== SUPPORTED_CHAIN_ID
  const queryClient = useQueryClient()
  const {
    getDispute,
    depositChallengerStake,
    withdraw,
    cancelDispute,
    refundIfUnfunded,
    challengeProof,
    resolve,
    getWithdrawable,
    getOwnershipMessage,
    getDisputeOracleConfig,
  } = useDisputeContract()

  const [showProofForm, setShowProofForm] = useState(false)
  const [showChallenge, setShowChallenge] = useState(false)
  const [counter, setCounter] = useState({ finalAmount: '', observedAt: '', signature: '' })
  const [counterExtra, setCounterExtra] = useState('')
  const [counterErrors, setCounterErrors] = useState<Record<string, string>>({})
  const [clockTick, setClockTick] = useState(() => Date.now())
  const [chainClock, setChainClock] = useState<{
    blockId: string
    blockTimestamp: number
    seenAt: number
  } | null>(null)

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const onTxError = (fallback: string) => (error: unknown) => {
    const msg = txError(error, fallback)
    if (msg) toast.error(msg)
  }
  const waitForReceipt = async (hash: `0x${string}`) => {
    if (!publicClient) throw new Error(t('detail.rpcUnavailable'))
    return await waitForSuccessfulReceipt(publicClient, hash)
  }
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['dispute', id] })
    queryClient.invalidateQueries({ queryKey: ['withdrawable', id, address] })
    queryClient.invalidateQueries({ queryKey: ['userDisputeCount'] })
    queryClient.invalidateQueries({ queryKey: ['userDisputes'] })
  }

  const { data: dispute, isLoading, isError: isDisputeError, error: disputeError } = useQuery({
    queryKey: ['dispute', id],
    queryFn: () => getDispute(parsedId!),
    enabled: parsedId !== null && !wrongNetwork,
    refetchInterval: 5000,
  })

  const { data: withdrawable = 0n, isError: isWithdrawableError, error: withdrawableError } = useQuery({
    queryKey: ['withdrawable', id, address],
    queryFn: () => (address ? getWithdrawable(parsedId!, address) : 0n),
    enabled: parsedId !== null && !!address && !wrongNetwork,
  })

  const hasLoadedDispute =
    !!dispute && dispute.claimant !== '0x0000000000000000000000000000000000000000'

  const chainTimeQuery = useQuery({
    queryKey: ['latestBlockClock', SUPPORTED_CHAIN_ID],
    queryFn: async () => {
      if (!publicClient) throw new Error(t('detail.rpcUnavailable'))
      const block = await publicClient.getBlock({ blockTag: 'latest' })
      return {
        blockId: block.hash ?? `${block.number}:${block.timestamp}`,
        blockTimestamp: Number(block.timestamp),
      }
    },
    enabled: !!publicClient && !wrongNetwork,
    refetchInterval: 5000,
  })

  useEffect(() => {
    const latest = chainTimeQuery.data
    if (!latest) return
    setChainClock((current) => (
      current?.blockId === latest.blockId
        ? current
        : { ...latest, seenAt: Date.now() }
    ))
  }, [chainTimeQuery.data])

  const initialOwnershipMessageQuery = useQuery({
    queryKey: ['ownershipMessage', id, 'initial'],
    queryFn: () => getOwnershipMessage(parsedId!, true),
    enabled: parsedId !== null && hasLoadedDispute && !wrongNetwork,
  })

  const finalOwnershipMessageQuery = useQuery({
    queryKey: ['ownershipMessage', id, 'final'],
    queryFn: () => getOwnershipMessage(parsedId!, false),
    enabled: parsedId !== null && hasLoadedDispute && !wrongNetwork,
  })

  const initialOwnershipMessage = initialOwnershipMessageQuery.data ?? ''
  const finalOwnershipMessage = finalOwnershipMessageQuery.data ?? ''
  const ownershipMessagesReady =
    !!initialOwnershipMessage &&
    !!finalOwnershipMessage &&
    !initialOwnershipMessageQuery.isPending &&
    !finalOwnershipMessageQuery.isPending &&
    !initialOwnershipMessageQuery.isError &&
    !finalOwnershipMessageQuery.isError
  const ownershipMessageError = initialOwnershipMessageQuery.error ?? finalOwnershipMessageQuery.error
  // Estima o tempo do próximo bloco a partir do último bloco observado. Assim o
  // relógio avança mesmo em uma chain local sem mineração periódica.
  const chainNow = chainClock
    ? chainClock.blockTimestamp + Math.max(0, Math.floor((clockTick - chainClock.seenAt) / 1000))
    : undefined
  const observedAtExample = chainNow ?? Math.floor(clockTick / 1000)

  const challengeQuorumQuery = useQuery({
    queryKey: ['oracleQuorumConfig', parsedId],
    queryFn: async () => {
      const [count, required] = await getDisputeOracleConfig(parsedId!)
      return { required: Number(required), oracleCount: Number(count) }
    },
    enabled: parsedId !== null && hasLoadedDispute && !wrongNetwork,
    staleTime: 30_000,
  })
  const challengeRequiredAttestations = challengeQuorumQuery.data?.required ?? null
  const challengeOracleCount = challengeQuorumQuery.data?.oracleCount ?? null
  const challengeQuorumReady =
    challengeRequiredAttestations !== null &&
    challengeRequiredAttestations > 0 &&
    challengeOracleCount !== null &&
    challengeOracleCount >= challengeRequiredAttestations

  const depositMutation = useMutation({
    mutationFn: async (amount: bigint) => {
      const txHash = await depositChallengerStake(parsedId!, amount)
      return await waitForReceipt(txHash)
    },
    onSuccess: () => { invalidate(); toast.success(t('detail.toast.depositSuccess')) },
    onError: onTxError(t('detail.error.deposit')),
  })

  const withdrawMutation = useMutation({
    mutationFn: async () => {
      const txHash = await withdraw(parsedId!)
      return await waitForReceipt(txHash)
    },
    onSuccess: () => { invalidate(); toast.success(t('detail.toast.withdrawSuccess')) },
    onError: onTxError(t('detail.error.withdraw')),
  })

  const cancelMutation = useMutation({
    mutationFn: async () => {
      const txHash = await cancelDispute(parsedId!)
      return await waitForReceipt(txHash)
    },
    onSuccess: () => { invalidate(); toast.success(t('detail.toast.cancelSuccess')) },
    onError: onTxError(t('detail.error.cancel')),
  })

  const refundMutation = useMutation({
    mutationFn: async () => {
      const txHash = await refundIfUnfunded(parsedId!)
      return await waitForReceipt(txHash)
    },
    onSuccess: () => { invalidate(); toast.success(t('detail.toast.refundSuccess')) },
    onError: onTxError(t('detail.error.refund')),
  })

  const resolveMutation = useMutation({
    mutationFn: async () => {
      const txHash = await resolve(parsedId!)
      return await waitForReceipt(txHash)
    },
    onSuccess: () => { invalidate(); toast.success(t('detail.toast.resolveSuccess')) },
    onError: onTxError(t('detail.error.resolve')),
  })

  const validateCounterAttestations = () => {
    const nextErrors: Record<string, string> = {}

    const counterFinal = parseNonNegativeBtcAmount(counter.finalAmount)
    if (counterFinal === null) {
      nextErrors.finalAmount = t('detail.validation.counterFinalInvalid')
    } else if (dispute && counterFinal >= BigInt(dispute.minFinalAmount)) {
      nextErrors.finalAmount = t('detail.validation.counterBelowMin')
    }

    if (!isUintString(counter.observedAt)) {
      nextErrors.observedAt = t('detail.validation.observedAt')
    } else if (dispute && BigInt(counter.observedAt) <= BigInt(dispute.proofObservedAt)) {
      nextErrors.observedAt = t('detail.validation.observedAtNewer')
    } else if (chainNow !== undefined && BigInt(counter.observedAt) > BigInt(chainNow)) {
      nextErrors.observedAt = t('detail.validation.observedAtFuture')
    } else if (chainNow !== undefined && BigInt(chainNow) - BigInt(counter.observedAt) > BigInt(MAX_ATTESTATION_AGE)) {
      nextErrors.observedAt = t('detail.validation.observedAtStale')
    }

    if (!isValidSignature(counter.signature)) {
      nextErrors.signature = t('detail.validation.signature')
    }

    if (!counterExtra.trim() && challengeRequiredAttestations !== null && challengeRequiredAttestations > 1) {
      nextErrors.extra = t('detail.validation.extraMissing', challengeRequiredAttestations, challengeRequiredAttestations - 1)
    } else if (counterExtra.trim()) {
      try {
        const parsed = JSON.parse(counterExtra) as unknown
        if (!Array.isArray(parsed)) throw new Error(t('detail.validation.extraArray'))
        if (
          challengeRequiredAttestations !== null &&
          parsed.length + 1 < challengeRequiredAttestations
        ) {
          throw new Error(t('detail.validation.extraMissing', challengeRequiredAttestations, challengeRequiredAttestations - (parsed.length + 1)))
        }
        if (challengeOracleCount !== null && parsed.length + 1 > challengeOracleCount) {
          throw new Error(t('detail.validation.extraTooMany', challengeOracleCount))
        }

        parsed.forEach((item, index) => {
          const a = item as Record<string, unknown>
          const label = t('detail.attestationLabel', index + 1)
          if (!a || typeof a !== 'object') throw new Error(t('detail.validation.extraObject', label))
          if (!isUintString(a.disputeId)) throw new Error(t('detail.validation.extraDisputeId', label))
          if (!isAddress(String(a.subject))) throw new Error(t('detail.validation.extraSubject', label))
          if (!isUintString(a.finalAmount)) throw new Error(t('detail.validation.extraFinalAmount', label))
          if (!isUintString(a.observedAt)) throw new Error(t('detail.validation.extraObservedAt', label))
          if (
            BigInt(String(a.disputeId)) !== BigInt(parsedId!) ||
            String(a.subject).toLowerCase() !== dispute?.claimant.toLowerCase()
          ) {
            throw new Error(t('detail.validation.extraDomain', label))
          }
          if (dispute && BigInt(String(a.finalAmount)) >= BigInt(dispute.minFinalAmount)) {
            throw new Error(t('detail.validation.extraBelowMin', label))
          }
          if (dispute && BigInt(String(a.observedAt)) <= BigInt(dispute.proofObservedAt)) {
            throw new Error(t('detail.validation.extraNewer', label))
          }
          if (chainNow !== undefined && BigInt(String(a.observedAt)) > BigInt(chainNow)) {
            throw new Error(t('detail.validation.extraObservedAtFuture', label))
          }
          if (chainNow !== undefined && BigInt(chainNow) - BigInt(String(a.observedAt)) > BigInt(MAX_ATTESTATION_AGE)) {
            throw new Error(t('detail.validation.extraObservedAtStale', label))
          }
          if (!isValidSignature(String(a.signature))) throw new Error(t('detail.validation.extraSignature', label))
        })
      } catch (error) {
        nextErrors.extra = error instanceof Error ? error.message : t('detail.validation.extraInvalid')
      }
    }

    setCounterErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const challengeMutation = useMutation({
    mutationFn: async () => {
      if (!dispute) throw new Error(t('detail.validation.disputeUnavailable'))
      const counterFinal = parseUnits(counter.finalAmount, 8)
      if (counterFinal >= BigInt(dispute.minFinalAmount)) {
        throw new Error(t('detail.validation.challengeBelowMin'))
      }
      const counterAttestation = {
        disputeId: BigInt(parsedId!),
        subject: dispute.claimant as `0x${string}`,
        finalAmount: counterFinal,
        observedAt: BigInt(counter.observedAt),
        signature: counter.signature.trim() as `0x${string}`,
      }
      const extras = counterExtra.trim()
        ? (JSON.parse(counterExtra) as any[]).map((a) => ({
            disputeId: BigInt(String(a.disputeId)),
            subject: String(a.subject).trim() as `0x${string}`,
            finalAmount: BigInt(String(a.finalAmount)),
            observedAt: BigInt(String(a.observedAt)),
            signature: String(a.signature).trim() as `0x${string}`,
          }))
        : []
      const txHash = await challengeProof(parsedId!, [counterAttestation, ...extras])
      return await waitForReceipt(txHash)
    },
    onSuccess: () => { invalidate(); setShowChallenge(false); setCounterExtra(''); setCounterErrors({}); toast.success(t('detail.toast.challengeSuccess')) },
    onError: onTxError(t('detail.error.challenge')),
  })

  if (parsedId === null) {
    return (
      <div className="surface-panel mx-auto max-w-xl p-8 text-center">
        <p className="muted-copy">{t('detail.invalidId')}</p>
        <Link to="/" className="btn btn-secondary mt-5">{t('detail.backDashboard')}</Link>
      </div>
    )
  }

  if (wrongNetwork) {
    return (
      <div className="surface-panel mx-auto max-w-xl p-8 text-center">
        <AlertTriangle className="mx-auto mb-4 h-12 w-12 text-amber-600" />
        <h2 className="mb-2 text-xl font-bold text-[var(--ink-strong)]">{t('detail.wrongNetwork.title')}</h2>
        <p className="mb-6 muted-copy">{t('detail.wrongNetwork.copy')}</p>
        <button
          onClick={() => switchChain?.({ chainId: SUPPORTED_CHAIN_ID })}
          className="btn btn-primary"
        >
          {t('common.switchNetwork')}
        </button>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="py-12 text-center">
        <div className="mx-auto h-12 w-12 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-[var(--bitcoin)]"></div>
        <p className="mt-4 muted-copy">{t('detail.loading')}</p>
      </div>
    )
  }

  if (isDisputeError) {
    const missingDispute = isMissingDisputeError(disputeError)
    return (
      <div className="surface-panel mx-auto max-w-xl p-8 text-center">
        <AlertTriangle className={`mx-auto mb-4 h-12 w-12 ${missingDispute ? 'text-amber-600' : 'text-red-700'}`} />
        <h2 className="mb-2 text-xl font-bold text-[var(--ink-strong)]">
          {missingDispute ? t('detail.notFound.title') : t('detail.readError.title')}
        </h2>
        <p className="mb-4 muted-copy">
          {missingDispute
            ? t('detail.notFound.copy')
            : t('detail.readError.copy')}
        </p>
        {!missingDispute && (
          <p className="code-panel mb-6 break-words p-3 text-left text-xs">
            {readErrorMessage(disputeError, t('detail.readFailure'))}
          </p>
        )}
        <Link to="/" className="btn btn-secondary">{t('detail.backDashboard')}</Link>
      </div>
    )
  }

  if (!dispute || dispute.claimant === '0x0000000000000000000000000000000000000000') {
    return (
      <div className="surface-panel mx-auto max-w-xl p-8 text-center">
        <p className="muted-copy">{t('detail.notFound.short')}</p>
        <Link to="/" className="btn btn-secondary mt-5">{t('detail.backDashboard')}</Link>
      </div>
    )
  }

  const state = Number(dispute.state)
  const proofStatus = Number(dispute.proofStatus)
  const isClaimant = address?.toLowerCase() === dispute.claimant?.toLowerCase()
  const isChallenger = address?.toLowerCase() === dispute.challenger?.toLowerCase()
  const isParticipant = isClaimant || isChallenger

  const createdAt = Number(dispute.createdAt)
  const fundingDeadline = createdAt + SETUP_PERIOD
  const proofDeadline = Number(dispute.deadline)
  const validationDeadline = Number(dispute.validationDeadline)

  const canDeposit = chainNow !== undefined && state === DisputeState.Created && isChallenger && Number(dispute.challengerStake) === 0 && createdAt > 0 && chainNow < fundingDeadline
  const canSubmitProof = chainNow !== undefined && ownershipMessagesReady && state === DisputeState.Funded && isClaimant && proofStatus === ProofStatus.None && proofDeadline > 0 && chainNow <= proofDeadline
  const canWithdraw = (state === DisputeState.Resolved || state === DisputeState.Cancelled) && withdrawable > 0n
  const canCancel = chainNow !== undefined && state === DisputeState.Funded && proofDeadline > 0 && chainNow > proofDeadline && proofStatus === ProofStatus.None
  const canRefund = chainNow !== undefined && state === DisputeState.Created && Number(dispute.challengerStake) === 0 && createdAt > 0 && chainNow >= fundingDeadline
  const canChallenge = chainNow !== undefined && challengeQuorumReady && state === DisputeState.ProofSubmitted && isChallenger && !dispute.proofChallenged && validationDeadline > 0 && chainNow <= validationDeadline
  const canResolve = chainNow !== undefined && state === DisputeState.ProofSubmitted && validationDeadline > 0 && chainNow > validationDeadline

  const ProofIcon =
    proofStatus === ProofStatus.Valid ? CheckCircle :
    proofStatus === ProofStatus.Invalid ? XCircle :
    AlertTriangle

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/" className="btn btn-ghost">
        <ArrowLeft className="h-4 w-4" />
        {t('common.back')}
      </Link>

      <section className="surface-panel overflow-hidden">
        <div className="flex flex-col justify-between gap-5 border-b border-[var(--border)] p-6 sm:flex-row sm:items-start sm:p-8">
          <div>
            <p className="eyebrow">{t('detail.sheet.eyebrow')}</p>
            <h1 className="mt-2 text-3xl font-black text-[var(--ink-strong)]">{t('detail.sheet.title', id)}</h1>
          </div>
          <span className={`status-pill ${stateColor(state)}`}>
            {stateName(state, t)}
          </span>
        </div>

        <div className="grid gap-4 p-6 sm:grid-cols-2 sm:p-8 lg:grid-cols-4">
          <div>
            <div className="meta-label mb-1">{t('detail.claimant')}</div>
            <div className="font-mono text-sm font-semibold text-[var(--ink)]">{shortAddress(dispute.claimant)}</div>
          </div>
          <div>
            <div className="meta-label mb-1">{t('detail.challenger')}</div>
            <div className="font-mono text-sm font-semibold text-[var(--ink)]">{shortAddress(dispute.challenger)}</div>
          </div>
          <div>
            <div className="meta-label mb-1">{t('detail.claimantStake')}</div>
            <div className="font-bold text-[var(--ink-strong)]">{formatEther(dispute.claimantStake || 0n)} {NATIVE_CURRENCY_SYMBOL}</div>
          </div>
          <div>
            <div className="meta-label mb-1">{t('detail.challengerStake')}</div>
            <div className="font-bold text-[var(--ink-strong)]">{formatEther(dispute.challengerStake || 0n)} {NATIVE_CURRENCY_SYMBOL}</div>
          </div>
        </div>
      </section>

      <section className="surface-panel p-6 sm:p-8">
        <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <p className="eyebrow">{t('detail.data.eyebrow')}</p>
            <h2 className="section-title mt-1">{t('detail.data.title')}</h2>
          </div>
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--muted-strong)]">
            <ProofIcon className="h-5 w-5 text-[var(--bitcoin-dark)]" />
            {proofStatusName(proofStatus, t)}
          </div>
        </div>

        <div className="space-y-5">
          <div className="border-b border-[var(--border)] pb-5">
            <div className="meta-label mb-2">{t('detail.initialBtcAddress')}</div>
            <div className="code-panel break-all p-3 text-sm">{dispute.initialAddress}</div>
            <div className="field-hint">{t('detail.initialValue')} {formatBtc(dispute.initialAmount)}</div>
          </div>

          <div className="border-b border-[var(--border)] pb-5">
            <div className="meta-label mb-2">{t('detail.finalBtcAddress')}</div>
            <div className="code-panel break-all p-3 text-sm">{dispute.finalAddress}</div>
            <div className="field-hint">{t('detail.expectedFinalValue')} {formatBtc(dispute.finalAmount)}</div>
            <div className="field-hint">{t('detail.minAcceptedValue')} {formatBtc(dispute.minFinalAmount)}</div>
          </div>

          {dispute.deadline && Number(dispute.deadline) > 0 && (
            <div className="flex items-start gap-3">
              <Clock className="mt-1 h-4 w-4 text-[var(--muted)]" />
              <div>
                <div className="meta-label">{t('detail.deadline')}</div>
                <div className="font-semibold text-[var(--ink)]">
                  {formatDateTime(new Date(Number(dispute.deadline) * 1000))}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {isWithdrawableError && (
        <div className="notice notice-error">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <div>
            <div className="font-bold">{t('detail.withdrawableError')}</div>
            <p className="mt-1 break-words text-sm">
              {readErrorMessage(withdrawableError, t('detail.withdrawableFailure'))}
            </p>
          </div>
        </div>
      )}

      {chainTimeQuery.isError && (
        <div className="notice notice-error">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p>{readErrorMessage(chainTimeQuery.error, t('detail.rpcUnavailable'))}</p>
        </div>
      )}

      {state === DisputeState.Funded && isClaimant && proofStatus === ProofStatus.None && !ownershipMessagesReady && (
        <div className={`notice ${ownershipMessageError ? 'notice-error' : 'notice-info'}`}>
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p>
            {ownershipMessageError
              ? readErrorMessage(ownershipMessageError, t('detail.proofContextError'))
              : t('detail.proofContextLoading')}
          </p>
        </div>
      )}

      {state === DisputeState.ProofSubmitted && isChallenger && challengeRequiredAttestations === null && (
        <div className={`notice ${challengeQuorumQuery.isError ? 'notice-error' : 'notice-info'}`}>
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p>
            {challengeQuorumQuery.isError
              ? readErrorMessage(challengeQuorumQuery.error, t('detail.challengeContextError'))
              : t('detail.challengeContextLoading')}
          </p>
        </div>
      )}

      {isConnected && (isParticipant || canCancel || canRefund || canResolve) && (
        <section className="surface-panel space-y-5 p-6 sm:p-8">
          <div>
            <p className="eyebrow">{t('detail.flow.eyebrow')}</p>
            <h2 className="section-title mt-1">{t('detail.flow.title')}</h2>
          </div>

          {canDeposit && (
            <div className="space-y-3">
              <label htmlFor="stake" className="field-label block">{t('detail.depositExact')}</label>
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <input
                  id="stake"
                  type="number"
                  value={formatEther(dispute.claimantStake || 0n)}
                  readOnly
                  className="field-input"
                />
                <button
                  onClick={() => depositMutation.mutate(dispute.claimantStake)}
                  disabled={depositMutation.isPending}
                  className="btn btn-primary"
                >
                  {t('detail.deposit')}
                </button>
              </div>
              <p className="field-hint">{t('detail.depositHint')}</p>
            </div>
          )}

          {canSubmitProof && (
            <div className="space-y-3">
              <button
                onClick={() => setShowProofForm(!showProofForm)}
                className="btn btn-primary w-full"
              >
                <ShieldCheck className="h-4 w-4" />
                {showProofForm ? t('detail.hideForm') : t('detail.submitProof')}
              </button>
              {showProofForm && (
                <ProofSubmissionForm
                  disputeId={parsedId}
                  chainNow={chainNow}
                  expectedInitialMessage={initialOwnershipMessage}
                  expectedFinalMessage={finalOwnershipMessage}
                  onSuccess={() => {
                    setShowProofForm(false)
                    queryClient.invalidateQueries({ queryKey: ['dispute', id] })
                  }}
                />
              )}
            </div>
          )}

          {canWithdraw && (
            <div className="space-y-3">
              <div className="notice notice-success">
                <CheckCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
                <div>
                  <div className="font-bold">{t('detail.withdrawable.title')}</div>
                  <div className="mt-1 text-lg font-black">{formatEther(withdrawable)} {NATIVE_CURRENCY_SYMBOL}</div>
                </div>
              </div>
              <button
                onClick={() => withdrawMutation.mutate()}
                disabled={withdrawMutation.isPending}
                className="btn btn-success w-full"
              >
                {t('detail.withdrawFunds')}
              </button>
            </div>
          )}

          {canCancel && (
            <button
              onClick={async () => {
                if (await confirmDialog(t('detail.confirm.cancel'), { confirmLabel: t('detail.confirm.cancelLabel') })) cancelMutation.mutate()
              }}
              disabled={cancelMutation.isPending}
              className="btn btn-danger w-full"
            >
              {t('detail.cancelButton')}
            </button>
          )}

          {canRefund && (
            <button
              onClick={async () => {
                if (await confirmDialog(t('detail.confirm.refund'), { confirmLabel: t('detail.confirm.refundLabel') })) refundMutation.mutate()
              }}
              disabled={refundMutation.isPending}
              className="btn btn-warning w-full"
            >
              {t('detail.refundButton')}
            </button>
          )}

          {canResolve && (
            <button
              onClick={() => resolveMutation.mutate()}
              disabled={resolveMutation.isPending}
              className="btn btn-success w-full"
            >
              {t('detail.resolve')}
            </button>
          )}

          {canChallenge && (
            <div className="space-y-3">
              <button
                onClick={() => setShowChallenge(!showChallenge)}
                className="btn btn-warning w-full"
              >
                {showChallenge ? t('detail.hideChallenge') : t('detail.challengeProof')}
              </button>
              {showChallenge && (
                <div className="surface-muted space-y-4 p-5">
                  <p className="text-sm muted-copy">
                    {t('detail.challenge.copy')}
                  </p>
                  <div>
                    <label htmlFor="counter-final" className="field-label mb-2 block">{t('detail.counterFinal.label')}</label>
                    <input id="counter-final" type="number" min="0" step="0.00000001" value={counter.finalAmount}
                      onChange={(e) => setCounter({ ...counter, finalAmount: e.target.value })}
                      aria-invalid={!!counterErrors.finalAmount}
                      aria-describedby={counterErrors.finalAmount ? 'counter-final-error' : undefined}
                      className="field-input" />
                    {counterErrors.finalAmount && <p id="counter-final-error" role="alert" className="field-error">{counterErrors.finalAmount}</p>}
                  </div>
                  <div>
                    <label htmlFor="counter-observed" className="field-label mb-2 block">{t('detail.counterObserved.label')}</label>
                    <input id="counter-observed" type="number" min="0" step="1" value={counter.observedAt}
                      onChange={(e) => setCounter({ ...counter, observedAt: e.target.value })}
                      aria-invalid={!!counterErrors.observedAt}
                      aria-describedby={counterErrors.observedAt ? 'counter-observed-error' : undefined}
                      className="field-input" />
                    {counterErrors.observedAt && <p id="counter-observed-error" role="alert" className="field-error">{counterErrors.observedAt}</p>}
                  </div>
                  <div>
                    <label htmlFor="counter-signature" className="field-label mb-2 block">{t('detail.counterSignature.label')}</label>
                    <textarea id="counter-signature" rows={2} value={counter.signature}
                      onChange={(e) => setCounter({ ...counter, signature: e.target.value })}
                      aria-invalid={!!counterErrors.signature}
                      aria-describedby={counterErrors.signature ? 'counter-signature-error' : undefined}
                      placeholder="0x..."
                      className="field-input font-mono text-sm" />
                    {counterErrors.signature && <p id="counter-signature-error" role="alert" className="field-error">{counterErrors.signature}</p>}
                  </div>
                  <div>
                    <label htmlFor="counter-extra" className="field-label mb-2 block">
                      {challengeRequiredAttestations !== null && challengeRequiredAttestations > 1
                        ? t('detail.counterExtra.labelWithMinimum', challengeRequiredAttestations - 1)
                        : t('detail.counterExtra.labelOptional')}
                    </label>
                    <textarea id="counter-extra" rows={2} value={counterExtra}
                      onChange={(e) => setCounterExtra(e.target.value)}
                      aria-invalid={!!counterErrors.extra}
                      aria-describedby={counterErrors.extra ? 'counter-extra-error' : undefined}
                      placeholder={`[{"disputeId":1,"subject":"0x...","finalAmount":"5000000000","observedAt":${observedAtExample},"signature":"0x..."}]`}
                      className="field-input font-mono text-xs" />
                    {counterErrors.extra && <p id="counter-extra-error" role="alert" className="field-error">{counterErrors.extra}</p>}
                  </div>
                  <button onClick={() => {
                    if (validateCounterAttestations()) challengeMutation.mutate()
                  }}
                    disabled={challengeMutation.isPending}
                    className="btn btn-warning w-full">
                    {t('detail.sendChallenge')}
                  </button>
                </div>
              )}
            </div>
          )}

          {!canDeposit && !canSubmitProof && !canWithdraw && !canCancel && !canRefund && !canResolve && !canChallenge && (
            <p className="py-4 text-center muted-copy">{t('detail.noActions')}</p>
          )}
        </section>
      )}

      {!isConnected && (
        <div className="notice notice-warning justify-center text-center">
          {t('detail.connectWalletActions')}
        </div>
      )}

      {isConnected && !isParticipant && (
        <div className="notice notice-info justify-center text-center">
          {t('detail.notParticipant')}
        </div>
      )}
    </div>
  )
}
