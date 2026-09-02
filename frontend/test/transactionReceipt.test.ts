import assert from 'node:assert/strict'
import test from 'node:test'
import type { PublicClient } from 'viem'
import { parseNonNegativeBtcAmount } from '../src/lib/bitcoinAmount.ts'
import { TransactionReceiptError, waitForSuccessfulReceipt } from '../src/lib/transactionReceipt.ts'

const hash = `0x${'1'.repeat(64)}` as const

function client(status: 'success' | 'reverted', reason?: 'cancelled' | 'replaced' | 'repriced') {
  return {
    waitForTransactionReceipt: async ({ onReplaced }: {
      onReplaced?: (replacement: { reason: 'cancelled' | 'replaced' | 'repriced' }) => void
    }) => {
      if (reason) onReplaced?.({ reason })
      return { status }
    },
  } as unknown as PublicClient
}

test('accepts a successful original transaction', async () => {
  assert.equal((await waitForSuccessfulReceipt(client('success'), hash)).status, 'success')
})

test('accepts a successful gas repricing', async () => {
  assert.equal((await waitForSuccessfulReceipt(client('success', 'repriced'), hash)).status, 'success')
})

test('rejects a reverted receipt', async () => {
  await assert.rejects(waitForSuccessfulReceipt(client('reverted'), hash), TransactionReceiptError)
})

for (const reason of ['cancelled', 'replaced'] as const) {
  test(`rejects a ${reason} transaction`, async () => {
    await assert.rejects(waitForSuccessfulReceipt(client('success', reason), hash), TransactionReceiptError)
  })
}

test('accepts zero but rejects empty, negative, and over-precision counter amounts', () => {
  assert.equal(parseNonNegativeBtcAmount('0'), 0n)
  assert.equal(parseNonNegativeBtcAmount('0.00000001'), 1n)
  assert.equal(parseNonNegativeBtcAmount(''), null)
  assert.equal(parseNonNegativeBtcAmount('-0.00000001'), null)
  assert.equal(parseNonNegativeBtcAmount('0.000000001'), null)
})
