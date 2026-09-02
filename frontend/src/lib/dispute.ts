// Fonte unica de verdade para os enums do contrato (espelha DisputeResolver.sol).
// DisputeState: CREATED=0, FUNDED=1, PROOF_SUBMITTED=2, RESOLVED=3, CANCELLED=4
// ProofStatus:  NONE=0, VALID=1, INVALID=2

export const DisputeState = {
  Created: 0,
  Funded: 1,
  ProofSubmitted: 2,
  Resolved: 3,
  Cancelled: 4,
} as const

export const ProofStatus = {
  None: 0,
  Valid: 1,
  Invalid: 2,
} as const

const STATE_COLORS = [
  'state-created',
  'state-funded',
  'state-proof',
  'state-resolved',
  'state-cancelled',
]

const STATE_KEYS = [
  'state.created',
  'state.funded',
  'state.proofSubmitted',
  'state.resolved',
  'state.cancelled',
]
const PROOF_STATUS_KEYS = ['proofStatus.none', 'proofStatus.valid', 'proofStatus.invalid']
const FALLBACK_STATES = ['Created', 'Funded', 'In challenge', 'Resolved', 'Cancelled']
const FALLBACK_PROOF = ['None', 'Valid', 'Invalid']

type Translate = (key: string) => string

export const stateName = (s: number, t?: Translate) => {
  const key = STATE_KEYS[s]
  return key && t ? t(key) : FALLBACK_STATES[s] ?? (t ? t('common.unknown') : 'Unknown')
}
export const stateColor = (s: number) => STATE_COLORS[s] ?? 'state-unknown'
export const proofStatusName = (p: number, t?: Translate) => {
  const key = PROOF_STATUS_KEYS[p]
  return key && t ? t(key) : FALLBACK_PROOF[p] ?? (t ? t('common.unknown') : 'Unknown')
}
