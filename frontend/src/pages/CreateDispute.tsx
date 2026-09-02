import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { isAddress, parseEther, parseUnits } from 'viem'
import { useAccount, useChainId, usePublicClient, useSwitchChain } from 'wagmi'
import { AlertCircle, ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react'
import { NATIVE_CURRENCY_SYMBOL, SUPPORTED_CHAIN_ID } from '../config/wagmi'
import { useDisputeContract } from '../hooks/useContract'
import { useI18n } from '../i18n'
import { waitForSuccessfulReceipt } from '../lib/transactionReceipt'
import { txError } from '../lib/txError'
import { toast } from '../store/toast'

const isP2wpkhAddress = (address: string) => /^bc1q[ac-hj-np-z02-9]{38}$/.test(address)
const isLegacyAddress = (address: string) => /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(address)
const looksLikeSupportedBtcAddress = (address: string) => {
  const trimmed = address.trim()
  return isP2wpkhAddress(trimmed) || isLegacyAddress(trimmed)
}
const parsePositiveUnits = (value: string, decimals: number) => {
  try {
    const parsed = parseUnits(value.trim(), decimals)
    return parsed > 0n ? parsed : null
  } catch {
    return null
  }
}

export default function CreateDispute() {
  const { t } = useI18n()
  const { address, isConnected } = useAccount()
  const chainId = useChainId()
  const { switchChain } = useSwitchChain()
  const wrongNetwork = isConnected && chainId !== SUPPORTED_CHAIN_ID
  const navigate = useNavigate()
  const publicClient = usePublicClient()
  const { createDispute } = useDisputeContract()

  const [formData, setFormData] = useState({
    challenger: '',
    initialAddress: '',
    finalAddress: '',
    initialAmount: '3',
    finalAmount: '200',
    minFinalAmount: '190',
    stakeAmount: '10',
  })

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  const validate = () => {
    const newErrors: Record<string, string> = {}
    const challengerAddress = formData.challenger.trim()

    if (!isAddress(challengerAddress)) {
      newErrors.challenger = t('create.validation.invalidEth')
    } else if (address && challengerAddress.toLowerCase() === address.toLowerCase()) {
      newErrors.challenger = t('create.validation.selfChallenge')
    }

    const initialBtcAddress = formData.initialAddress.trim()
    const finalBtcAddress = formData.finalAddress.trim()
    if (!looksLikeSupportedBtcAddress(initialBtcAddress)) {
      newErrors.initialAddress = t('create.validation.invalidBtc')
    }

    if (!looksLikeSupportedBtcAddress(finalBtcAddress)) {
      newErrors.finalAddress = t('create.validation.invalidBtc')
    } else if (initialBtcAddress.toLowerCase() === finalBtcAddress.toLowerCase()) {
      newErrors.finalAddress = t('create.validation.sameBtc')
    }

    const initial = parsePositiveUnits(formData.initialAmount, 8)
    const final = parsePositiveUnits(formData.finalAmount, 8)
    const minFinal = parsePositiveUnits(formData.minFinalAmount, 8)

    if (initial === null) {
      newErrors.initialAmount = t('create.validation.initialUnits')
    }

    if (final === null) {
      newErrors.finalAmount = t('create.validation.finalUnits')
    } else if (initial !== null && final <= initial) {
      newErrors.finalAmount = t('create.validation.finalGreater')
    }

    if (minFinal === null) {
      newErrors.minFinalAmount = t('create.validation.minFinalUnits')
    } else if (final !== null && initial !== null) {
      const tolerance = final - minFinal
      const maxTolerance = (final * 1000n) / 10_000n
      if (minFinal <= initial || minFinal > final || tolerance > maxTolerance) {
        newErrors.minFinalAmount = t('create.validation.minFinalRange')
      }
    }

    if (parsePositiveUnits(formData.stakeAmount, 18) === null) {
      newErrors.stakeAmount = t('create.validation.stakePositive')
    }

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!isConnected || !address) {
      toast.error(t('create.toast.connectWallet'))
      return
    }

    if (wrongNetwork) {
      toast.error(t('create.toast.wrongNetwork'))
      return
    }

    if (!validate()) return

    setIsSubmitting(true)

    try {
      const initialAmount = parseUnits(formData.initialAmount, 8)
      const finalAmount = parseUnits(formData.finalAmount, 8)
      const minFinalAmount = parseUnits(formData.minFinalAmount, 8)
      const stakeAmount = parseEther(formData.stakeAmount)

      const txHash = await createDispute(
        formData.challenger.trim(),
        formData.initialAddress.trim(),
        formData.finalAddress.trim(),
        initialAmount,
        finalAmount,
        minFinalAmount,
        stakeAmount
      )

      if (!publicClient) throw new Error(t('common.unavailableRpc'))
      await waitForSuccessfulReceipt(publicClient, txHash)

      toast.success(t('create.toast.success'))
      navigate('/my-disputes')
    } catch (error: unknown) {
      const msg = txError(error, t('create.toast.failure'))
      if (msg) toast.error(msg)
    } finally {
      setIsSubmitting(false)
    }
  }

  if (!isConnected) {
    return (
      <div className="surface-panel mx-auto max-w-2xl p-8 text-center">
        <AlertCircle className="mx-auto mb-4 h-12 w-12 text-amber-600" />
        <h2 className="mb-3 text-2xl font-bold text-[var(--ink-strong)]">{t('common.walletNotConnected.title')}</h2>
        <p className="muted-copy">{t('common.walletNotConnected.create')}</p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Link to="/" className="btn btn-ghost">
        <ArrowLeft className="h-4 w-4" />
        {t('common.back')}
      </Link>

      <section className="surface-panel overflow-hidden">
        <div className="border-b border-[var(--border)] p-6 sm:p-8">
          <p className="eyebrow">{t('create.heading.eyebrow')}</p>
          <div className="mt-2 flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div>
              <h1 className="text-3xl font-black text-[var(--ink-strong)]">{t('create.heading.title')}</h1>
              <p className="mt-2 max-w-2xl muted-copy">
                {t('create.heading.description')}
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-2 text-sm font-semibold text-[var(--muted-strong)]">
              <ShieldCheck className="h-4 w-4 text-[var(--bitcoin-dark)]" />
              {t('create.heading.stake', NATIVE_CURRENCY_SYMBOL)}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-8 p-6 sm:p-8">
          <section className="space-y-5">
            <div>
              <h2 className="section-title text-lg">{t('create.participants.title')}</h2>
              <p className="mt-1 text-sm muted-copy">{t('create.participants.hint')}</p>
            </div>
            <div>
              <label htmlFor="challenger" className="field-label mb-2 block">
                {t('create.challenger.label')}
              </label>
              <input
                id="challenger"
                type="text"
                value={formData.challenger}
                onChange={(e) => setFormData({ ...formData, challenger: e.target.value })}
                placeholder="0x..."
                aria-invalid={!!errors.challenger}
                aria-describedby={errors.challenger ? 'challenger-error' : undefined}
                className="field-input"
              />
              {errors.challenger && (
                <p id="challenger-error" role="alert" className="field-error">{errors.challenger}</p>
              )}
            </div>
          </section>

          <section className="space-y-5 border-t border-[var(--border)] pt-8">
            <div>
              <h2 className="section-title text-lg">{t('create.bitcoin.title')}</h2>
              <p className="mt-1 text-sm muted-copy">{t('create.bitcoin.hint')}</p>
            </div>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label htmlFor="initialAddress" className="field-label mb-2 block">
                  {t('create.initialAddress.label')}
                </label>
                <input
                  id="initialAddress"
                  type="text"
                  value={formData.initialAddress}
                  onChange={(e) => setFormData({ ...formData, initialAddress: e.target.value })}
                  placeholder="bc1q..."
                  aria-invalid={!!errors.initialAddress}
                  aria-describedby={errors.initialAddress ? 'initialAddress-error' : undefined}
                  className="field-input"
                />
                {errors.initialAddress && (
                  <p id="initialAddress-error" role="alert" className="field-error">{errors.initialAddress}</p>
                )}
              </div>

              <div>
                <label htmlFor="finalAddress" className="field-label mb-2 block">
                  {t('create.finalAddress.label')}
                </label>
                <input
                  id="finalAddress"
                  type="text"
                  value={formData.finalAddress}
                  onChange={(e) => setFormData({ ...formData, finalAddress: e.target.value })}
                  placeholder="bc1q..."
                  aria-invalid={!!errors.finalAddress}
                  aria-describedby={errors.finalAddress ? 'finalAddress-error' : undefined}
                  className="field-input"
                />
                {errors.finalAddress && (
                  <p id="finalAddress-error" role="alert" className="field-error">{errors.finalAddress}</p>
                )}
              </div>
            </div>
          </section>

          <section className="space-y-5 border-t border-[var(--border)] pt-8">
            <div>
              <h2 className="section-title text-lg">{t('create.terms.title')}</h2>
              <p className="mt-1 text-sm muted-copy">{t('create.terms.hint', NATIVE_CURRENCY_SYMBOL)}</p>
            </div>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              <div>
                <label htmlFor="initialAmount" className="field-label mb-2 block">
                  {t('create.initialAmount.label')}
                </label>
                <input
                  id="initialAmount"
                  type="number"
                  min="0"
                  step="0.00000001"
                  value={formData.initialAmount}
                  onChange={(e) => setFormData({ ...formData, initialAmount: e.target.value })}
                  aria-invalid={!!errors.initialAmount}
                  aria-describedby={errors.initialAmount ? 'initialAmount-error' : undefined}
                  className="field-input"
                />
                {errors.initialAmount && (
                  <p id="initialAmount-error" role="alert" className="field-error">{errors.initialAmount}</p>
                )}
              </div>

              <div>
                <label htmlFor="finalAmount" className="field-label mb-2 block">
                  {t('create.finalAmount.label')}
                </label>
                <input
                  id="finalAmount"
                  type="number"
                  min="0"
                  step="0.00000001"
                  value={formData.finalAmount}
                  onChange={(e) => setFormData({ ...formData, finalAmount: e.target.value })}
                  aria-invalid={!!errors.finalAmount}
                  aria-describedby={errors.finalAmount ? 'finalAmount-error' : undefined}
                  className="field-input"
                />
                {errors.finalAmount && (
                  <p id="finalAmount-error" role="alert" className="field-error">{errors.finalAmount}</p>
                )}
              </div>

              <div>
                <label htmlFor="minFinalAmount" className="field-label mb-2 block">
                  {t('create.minFinalAmount.label')}
                </label>
                <input
                  id="minFinalAmount"
                  type="number"
                  min="0"
                  step="0.00000001"
                  value={formData.minFinalAmount}
                  onChange={(e) => setFormData({ ...formData, minFinalAmount: e.target.value })}
                  aria-invalid={!!errors.minFinalAmount}
                  aria-describedby={errors.minFinalAmount ? 'minFinalAmount-error' : 'minFinalAmount-hint'}
                  className="field-input"
                />
                {errors.minFinalAmount && (
                  <p id="minFinalAmount-error" role="alert" className="field-error">{errors.minFinalAmount}</p>
                )}
                <p id="minFinalAmount-hint" className="field-hint">{t('create.minFinalAmount.hint')}</p>
              </div>
            </div>

            <div>
              <label htmlFor="stakeAmount" className="field-label mb-2 block">
                {t('create.stake.label', NATIVE_CURRENCY_SYMBOL)}
              </label>
              <input
                id="stakeAmount"
                type="number"
                min="0"
                step="0.01"
                value={formData.stakeAmount}
                onChange={(e) => setFormData({ ...formData, stakeAmount: e.target.value })}
                aria-invalid={!!errors.stakeAmount}
                aria-describedby={errors.stakeAmount ? 'stakeAmount-error' : 'stakeAmount-hint'}
                className="field-input"
              />
              {errors.stakeAmount && (
                <p id="stakeAmount-error" role="alert" className="field-error">{errors.stakeAmount}</p>
              )}
              <p id="stakeAmount-hint" className="field-hint">{t('create.stake.hint')}</p>
            </div>
          </section>

          <div className="surface-muted p-4">
            <h3 className="mb-3 text-sm font-bold text-[var(--ink-strong)]">{t('create.summary.title')}</h3>
            <div className="grid gap-3 text-sm text-[var(--muted-strong)] sm:grid-cols-3">
              <p><span className="font-semibold text-[var(--ink)]">{t('create.summary.path')}</span> {formData.initialAmount} BTC {t('common.to')} {formData.finalAmount} BTC</p>
              <p><span className="font-semibold text-[var(--ink)]">{t('create.summary.minimum')}</span> {formData.minFinalAmount} BTC</p>
              <p><span className="font-semibold text-[var(--ink)]">{t('create.summary.stake')}</span> {formData.stakeAmount} {NATIVE_CURRENCY_SYMBOL}</p>
            </div>
          </div>

          {wrongNetwork && (
            <div className="notice notice-warning items-center justify-between">
              <span className="text-sm font-semibold">{t('common.wrongNetwork')}</span>
              <button
                type="button"
                onClick={() => switchChain?.({ chainId: SUPPORTED_CHAIN_ID })}
                className="btn btn-primary shrink-0"
              >
                {t('common.switchNetwork')}
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || wrongNetwork}
            className="btn btn-primary w-full"
          >
            {isSubmitting ? t('create.submit.pending') : t('create.submit')}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </section>
    </div>
  )
}
