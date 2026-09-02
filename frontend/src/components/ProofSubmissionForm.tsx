import { useState } from 'react'
import { isAddress, parseUnits } from 'viem'
import { useAccount, usePublicClient } from 'wagmi'
import { useDisputeContract } from '../hooks/useContract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Check, Clipboard } from 'lucide-react'
import { useI18n } from '../i18n'
import { waitForSuccessfulReceipt } from '../lib/transactionReceipt'
import { txError } from '../lib/txError'
import { toast } from '../store/toast'

const MAX_ATTESTATION_AGE = 24 * 60 * 60

interface ProofSubmissionFormProps {
  disputeId: number
  chainNow?: number
  expectedInitialMessage?: string
  expectedFinalMessage?: string
  onSuccess?: () => void
}

// Assinatura hex de exatamente 65 bytes (130 chars apos 0x).
const isValidSignature = (sig: string) =>
  /^0x[0-9a-fA-F]{130}$/.test(sig.trim())

const isP2wpkhAddress = (address: string) => /^bc1q[ac-hj-np-z02-9]{38}$/.test(address)
const isLegacyAddress = (address: string) => /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(address)
const looksLikeSupportedBtcAddress = (address: string) => {
  const trimmed = address.trim()
  return isP2wpkhAddress(trimmed) || isLegacyAddress(trimmed)
}

const isUintString = (value: unknown) => /^\d+$/.test(String(value))
const isPositiveBtcAmount = (value: string) => {
  try {
    return parseUnits(value.trim(), 8) > 0n
  } catch {
    return false
  }
}

export default function ProofSubmissionForm({
  disputeId,
  chainNow,
  expectedInitialMessage,
  expectedFinalMessage,
  onSuccess,
}: ProofSubmissionFormProps) {
  const observedAtExample = chainNow ?? Math.floor(Date.now() / 1000)
  const { t } = useI18n()
  const { submitProof, getDisputeOracleConfig } = useDisputeContract()
  const { address } = useAccount()
  const publicClient = usePublicClient()
  const queryClient = useQueryClient()

  const [initialProof, setInitialProof] = useState({ btcAddress: '', message: '', signature: '', pubKeyX: '', pubKeyY: '' })
  const [finalProof, setFinalProof] = useState({ btcAddress: '', message: '', signature: '', pubKeyX: '', pubKeyY: '' })

  // Atestacao off-chain: oraculo assina dominio da disputa + termos on-chain + valor observado.
  const [attestation, setAttestation] = useState({ finalAmount: '', observedAt: '', signature: '' })
  // Atestacoes adicionais (JSON) para quorum multi-oraculo (opcional).
  const [extraAtts, setExtraAtts] = useState('')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [copiedMessage, setCopiedMessage] = useState<string | null>(null)

  const quorumQuery = useQuery({
    queryKey: ['oracleQuorumConfig', disputeId],
    queryFn: async () => {
      const [count, required] = await getDisputeOracleConfig(disputeId)
      return { required: Number(required), oracleCount: Number(count) }
    },
    staleTime: 30_000,
  })
  const quorumConfig = quorumQuery.data

  const requiredAttestations =
    quorumConfig && quorumConfig.required > 0 ? quorumConfig.required : null
  const oracleCount = quorumConfig?.oracleCount ?? null
  const quorumReady =
    requiredAttestations !== null &&
    oracleCount !== null &&
    oracleCount >= requiredAttestations
  const extraAttestationsNeeded =
    requiredAttestations !== null ? Math.max(0, requiredAttestations - 1) : 0

  const isHex32 = (s: string) => /^0x[0-9a-fA-F]{64}$/.test(s)
  const validateProofPart = (
    p: typeof initialProof,
    prefix: string,
    expectedMessage: string | undefined,
    e: Record<string, string>
  ) => {
    if (!looksLikeSupportedBtcAddress(p.btcAddress)) e[`${prefix}Address`] = t('proof.validation.invalidAddress')
    if (expectedMessage && p.message !== expectedMessage) e[`${prefix}Message`] = t('proof.validation.messageMismatch')
    else if (!p.message || p.message.length < 10) e[`${prefix}Message`] = t('proof.validation.messageShort')
    if (!isValidSignature(p.signature)) e[`${prefix}Signature`] = t('proof.validation.signatureHex')
    if (!isHex32(p.pubKeyX) || !isHex32(p.pubKeyY)) e[`${prefix}Pub`] = t('proof.validation.pubRequired')
  }

  const parseExtraAttestations = () =>
    extraAtts.trim()
      ? (JSON.parse(extraAtts) as any[]).map((a) => ({
          disputeId: BigInt(String(a.disputeId)),
          subject: String(a.subject).trim() as `0x${string}`,
          finalAmount: BigInt(String(a.finalAmount)),
          observedAt: BigInt(String(a.observedAt)),
          signature: String(a.signature).trim() as `0x${string}`,
        }))
      : []

  const validateExtraAttestations = (e: Record<string, string>) => {
    if (!extraAtts.trim()) {
      if (requiredAttestations !== null && requiredAttestations > 1) {
        e.extraAtts = t('proof.validation.extraRequired', requiredAttestations, extraAttestationsNeeded)
      }
      return
    }

    try {
      const parsed = JSON.parse(extraAtts) as unknown
      if (!Array.isArray(parsed)) throw new Error(t('proof.validation.extraArray'))
      if (requiredAttestations !== null && parsed.length + 1 < requiredAttestations) {
        throw new Error(t('proof.validation.extraMissing', requiredAttestations, requiredAttestations - (parsed.length + 1)))
      }
      if (oracleCount !== null && parsed.length + 1 > oracleCount) {
        throw new Error(t('proof.validation.extraTooMany', oracleCount))
      }

      parsed.forEach((item, index) => {
        const a = item as Record<string, unknown>
        const label = t('proof.validation.attestationLabel', index + 1)
        if (!a || typeof a !== 'object') throw new Error(t('proof.validation.invalidObject', label))
        if (!isUintString(a.disputeId)) throw new Error(t('proof.validation.disputeIdInt', label))
        if (!isAddress(String(a.subject))) throw new Error(t('proof.validation.subjectEth', label))
        if (
          BigInt(String(a.disputeId)) !== BigInt(disputeId) ||
          String(a.subject).toLowerCase() !== address?.toLowerCase()
        ) {
          throw new Error(t('proof.validation.domainMismatch', label))
        }
        if (!isUintString(a.finalAmount)) throw new Error(t('proof.validation.finalSats', label))
        if (!isUintString(a.observedAt)) throw new Error(t('proof.validation.observedAtUnix', label))
        if (chainNow !== undefined && BigInt(String(a.observedAt)) > BigInt(chainNow)) {
          throw new Error(t('proof.validation.observedAtFuture', label))
        }
        if (chainNow !== undefined && BigInt(chainNow) - BigInt(String(a.observedAt)) > BigInt(MAX_ATTESTATION_AGE)) {
          throw new Error(t('proof.validation.observedAtStale', label))
        }
        if (!isValidSignature(String(a.signature))) throw new Error(t('proof.validation.extraSignature', label))
      })
    } catch (error) {
      e.extraAtts = error instanceof Error ? error.message : t('proof.validation.extraInvalid')
    }
  }

  const validate = () => {
    const e: Record<string, string> = {}
    validateProofPart(initialProof, 'initial', expectedInitialMessage, e)
    validateProofPart(finalProof, 'final', expectedFinalMessage, e)

    if (!isPositiveBtcAmount(attestation.finalAmount))
      e.attFinal = t('proof.validation.attFinalInvalid')
    if (!/^\d+$/.test(attestation.observedAt))
      e.attObserved = t('proof.validation.attObserved')
    else if (chainNow !== undefined && BigInt(attestation.observedAt) > BigInt(chainNow))
      e.attObserved = t('proof.validation.attObservedFuture')
    else if (chainNow !== undefined && BigInt(chainNow) - BigInt(attestation.observedAt) > BigInt(MAX_ATTESTATION_AGE))
      e.attObserved = t('proof.validation.attObservedStale')
    if (!isValidSignature(attestation.signature))
      e.attSig = t('proof.validation.attSig')
    if (!address) e.att = t('proof.validation.connectClaimant')
    if (!quorumReady) e.quorum = t('proof.validation.quorumUnavailable')
    validateExtraAttestations(e)

    setErrors(e)
    return Object.keys(e).length === 0
  }

  const copyExpectedMessage = async (message: string, key: string) => {
    try {
      await navigator.clipboard.writeText(message)
      setCopiedMessage(key)
      window.setTimeout(() => setCopiedMessage((current) => (current === key ? null : current)), 1200)
      toast.success(t('proof.toast.copySuccess'))
    } catch {
      toast.error(t('proof.toast.copyFailure'))
    }
  }

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!publicClient) throw new Error(t('proof.rpcUnavailable'))
      const toProof = (p: typeof initialProof) => ({
        btcAddress: p.btcAddress.trim(),
        message: p.message,
        signature: p.signature.trim() as `0x${string}`,
        pubKeyX: p.pubKeyX.trim() as `0x${string}`,
        pubKeyY: p.pubKeyY.trim() as `0x${string}`,
      })
      const att = {
        disputeId: BigInt(disputeId),
        subject: address as `0x${string}`,
        finalAmount: parseUnits(attestation.finalAmount, 8),
        observedAt: BigInt(attestation.observedAt),
        signature: attestation.signature.trim() as `0x${string}`,
      }
      const extras = parseExtraAttestations()
      const txHash = await submitProof(disputeId, toProof(initialProof), toProof(finalProof), [att, ...extras])
      return await waitForSuccessfulReceipt(publicClient, txHash)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dispute', disputeId] })
      if (onSuccess) onSuccess()
      toast.success(t('proof.toast.success'))
    },
    onError: (error: unknown) => {
      console.error('Error submitting proof:', error)
      const msg = txError(error, t('proof.error.submit'))
      if (msg) toast.error(msg)
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (validate()) submitMutation.mutate()
  }

  const proofFields = (
    label: string,
    state: typeof initialProof,
    setState: (s: typeof initialProof) => void,
    prefix: string,
    expectedMessage?: string
  ) => (
    <div className="space-y-4">
      <h4 className="text-base font-bold text-[var(--ink-strong)]">{label}</h4>
      <div>
        <label htmlFor={`${prefix}-address`} className="field-label mb-2 block">{t('proof.address.label')}</label>
        <input id={`${prefix}-address`} value={state.btcAddress} onChange={(ev) => setState({ ...state, btcAddress: ev.target.value })}
          aria-invalid={!!errors[`${prefix}Address`]}
          aria-describedby={errors[`${prefix}Address`] ? `${prefix}-address-error` : undefined}
          placeholder="bc1q..." className="field-input" />
        {errors[`${prefix}Address`] && <p id={`${prefix}-address-error`} role="alert" className="field-error">{errors[`${prefix}Address`]}</p>}
      </div>
      <div>
        <label htmlFor={`${prefix}-message`} className="field-label mb-2 block">{t('proof.message.label')}</label>
        {expectedMessage && (
          <div className="code-panel mb-2 overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
              <span className="text-xs font-semibold text-white/70">{t('proof.canonicalMessage')}</span>
              <button
                type="button"
                onClick={() => copyExpectedMessage(expectedMessage, prefix)}
                title={t('proof.copyCanonical.title')}
                aria-label={t('proof.copyCanonical.aria')}
                className="btn btn-icon border-white/10 bg-white/10 text-white hover:bg-white/15"
              >
                {copiedMessage === prefix ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}
              </button>
            </div>
            <pre className="whitespace-pre-wrap break-words p-3 text-xs text-white/84">
              {expectedMessage}
            </pre>
          </div>
        )}
        <textarea id={`${prefix}-message`} value={state.message} onChange={(ev) => setState({ ...state, message: ev.target.value })} rows={2}
          aria-invalid={!!errors[`${prefix}Message`]}
          aria-describedby={errors[`${prefix}Message`] ? `${prefix}-message-error` : undefined}
          placeholder={expectedMessage || t('proof.message.placeholder')} className="field-input" />
        {errors[`${prefix}Message`] && <p id={`${prefix}-message-error`} role="alert" className="field-error">{errors[`${prefix}Message`]}</p>}
      </div>
      <div>
        <label htmlFor={`${prefix}-signature`} className="field-label mb-2 block">{t('proof.signature.label')}</label>
        <textarea id={`${prefix}-signature`} value={state.signature} onChange={(ev) => setState({ ...state, signature: ev.target.value })} rows={2}
          aria-invalid={!!errors[`${prefix}Signature`]}
          aria-describedby={errors[`${prefix}Signature`] ? `${prefix}-signature-error` : undefined}
          placeholder="0x..." className="field-input font-mono text-sm" />
        {errors[`${prefix}Signature`] && <p id={`${prefix}-signature-error`} role="alert" className="field-error">{errors[`${prefix}Signature`]}</p>}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${prefix}-pubx`} className="field-label mb-2 block">{t('proof.pubX.label')}</label>
          <input id={`${prefix}-pubx`} value={state.pubKeyX} onChange={(ev) => setState({ ...state, pubKeyX: ev.target.value })}
            aria-invalid={!!errors[`${prefix}Pub`]}
            aria-describedby={errors[`${prefix}Pub`] ? `${prefix}-pub-error` : undefined}
            placeholder="0x..." className="field-input font-mono text-xs" />
        </div>
        <div>
          <label htmlFor={`${prefix}-puby`} className="field-label mb-2 block">{t('proof.pubY.label')}</label>
          <input id={`${prefix}-puby`} value={state.pubKeyY} onChange={(ev) => setState({ ...state, pubKeyY: ev.target.value })}
            aria-invalid={!!errors[`${prefix}Pub`]}
            aria-describedby={errors[`${prefix}Pub`] ? `${prefix}-pub-error` : undefined}
            placeholder="0x..." className="field-input font-mono text-xs" />
        </div>
      </div>
      {errors[`${prefix}Pub`] && <p id={`${prefix}-pub-error`} role="alert" className="field-error">{errors[`${prefix}Pub`]}</p>}
    </div>
  )

  return (
    <form onSubmit={handleSubmit} className="surface-muted mt-4 space-y-6 p-5 sm:p-6">
      <h3 className="section-title text-lg">{t('proof.title')}</h3>

      {proofFields(t('proof.initialTitle'), initialProof, setInitialProof, 'initial', expectedInitialMessage)}
      <div className="border-t border-[var(--border)] pt-5">
        {proofFields(t('proof.finalTitle'), finalProof, setFinalProof, 'final', expectedFinalMessage)}
      </div>

      {/* Atestacao do oraculo */}
      <div className="space-y-4 border-t border-[var(--border)] pt-5">
        <h4 className="text-base font-bold text-[var(--ink-strong)]">{t('proof.oracle.title')}</h4>
        {quorumQuery.isPending && (
          <div className="notice notice-info">{t('proof.quorum.loading')}</div>
        )}
        {quorumQuery.isError && (
          <div className="notice notice-error">
            {txError(quorumQuery.error, t('proof.quorum.loadError'))}
          </div>
        )}
        {requiredAttestations !== null && (
          <p className="text-sm muted-copy">
            {t('proof.quorum.base', requiredAttestations, oracleCount ?? '?')}
            {extraAttestationsNeeded > 0
              ? t('proof.quorum.extra', extraAttestationsNeeded)
              : t('proof.quorum.one')}
          </p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="att-final" className="field-label mb-2 block">{t('proof.attFinal.label')}</label>
            <input id="att-final" type="number" min="0" step="0.00000001" value={attestation.finalAmount}
              onChange={(e) => setAttestation({ ...attestation, finalAmount: e.target.value })}
              aria-invalid={!!errors.attFinal}
              aria-describedby={errors.attFinal ? 'att-final-error' : undefined}
              className="field-input" />
            {errors.attFinal && <p id="att-final-error" role="alert" className="field-error">{errors.attFinal}</p>}
          </div>
          <div>
            <label htmlFor="att-observed" className="field-label mb-2 block">{t('proof.attObserved.label')}</label>
            <input id="att-observed" type="number" min="0" step="1" value={attestation.observedAt}
              onChange={(e) => setAttestation({ ...attestation, observedAt: e.target.value })}
              aria-invalid={!!errors.attObserved}
              aria-describedby={errors.attObserved ? 'att-observed-error' : undefined}
              placeholder={String(observedAtExample)} className="field-input" />
            {errors.attObserved && <p id="att-observed-error" role="alert" className="field-error">{errors.attObserved}</p>}
          </div>
        </div>
        <div>
          <label htmlFor="att-signature" className="field-label mb-2 block">{t('proof.attSignature.label')}</label>
          <textarea id="att-signature" value={attestation.signature} onChange={(e) => setAttestation({ ...attestation, signature: e.target.value })} rows={2}
            aria-invalid={!!errors.attSig}
            aria-describedby={errors.attSig ? 'att-signature-error' : undefined}
            placeholder="0x..." className="field-input font-mono text-sm" />
          {errors.attSig && <p id="att-signature-error" role="alert" className="field-error">{errors.attSig}</p>}
        </div>
        {errors.att && <p role="alert" className="field-error">{errors.att}</p>}
        {errors.quorum && <p role="alert" className="field-error">{errors.quorum}</p>}
        <div>
          <label htmlFor="att-extra" className="field-label mb-2 block">
            {extraAttestationsNeeded > 0
              ? t('proof.extra.labelWithMinimum', extraAttestationsNeeded)
              : t('proof.extra.labelOptional')}
          </label>
          <textarea id="att-extra" value={extraAtts} onChange={(e) => setExtraAtts(e.target.value)} rows={2}
            aria-invalid={!!errors.extraAtts}
            aria-describedby={errors.extraAtts ? 'att-extra-error' : undefined}
            placeholder={`[{"disputeId":1,"subject":"0x...","finalAmount":"20000000000","observedAt":${observedAtExample},"signature":"0x..."}]`}
            className="field-input font-mono text-xs" />
          {errors.extraAtts && <p id="att-extra-error" role="alert" className="field-error">{errors.extraAtts}</p>}
        </div>
      </div>

      <div className="notice notice-info">
        <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
        <div className="text-sm">
          {t('proof.info')}
        </div>
      </div>

      <button type="submit" disabled={submitMutation.isPending || !quorumReady}
        className="btn btn-primary w-full">
        {submitMutation.isPending ? t('proof.submit.pending') : t('proof.submit')}
      </button>
    </form>
  )
}
