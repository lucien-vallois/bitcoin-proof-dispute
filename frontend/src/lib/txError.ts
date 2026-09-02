// Mapeia erros de transacao (viem/wagmi) para mensagens amigaveis em PT-BR.
// Retorna null quando o usuario cancelou (nao deve virar um alerta de erro).
export function txError(e: unknown, fallback = 'Falha na transação'): string | null {
  // Percorre a cadeia de `cause` procurando uma rejeicao do usuario em qualquer nivel.
  const seen = new Set<unknown>()
  let cur: any = e
  while (cur && typeof cur === 'object' && !seen.has(cur)) {
    seen.add(cur)
    if (cur.name === 'UserRejectedRequestError' || cur.code === 4001) return null
    cur = cur.cause
  }

  const err = e as { name?: string; shortMessage?: string; message?: string }
  if (err?.name === 'TransactionReceiptError') return fallback
  const msg = err?.message || ''
  if (/user rejected|rejected the request|denied transaction/i.test(msg)) return null
  return err?.shortMessage || msg || fallback
}
