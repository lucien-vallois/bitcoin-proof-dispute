import { parseUnits } from 'viem'

export function parseNonNegativeBtcAmount(value: string): bigint | null {
  const normalized = value.trim()
  if (!/^(?:\d+(?:\.\d{1,8})?|\.\d{1,8})$/.test(normalized)) return null
  try {
    const amount = parseUnits(normalized, 8)
    return amount >= 0n ? amount : null
  } catch {
    return null
  }
}
