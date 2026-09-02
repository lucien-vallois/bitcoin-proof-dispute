import type { Hash, PublicClient, TransactionReceipt } from 'viem'

export class TransactionReceiptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransactionReceiptError'
  }
}

export async function waitForSuccessfulReceipt(
  client: PublicClient,
  hash: Hash,
): Promise<TransactionReceipt> {
  let replacementReason: 'cancelled' | 'replaced' | 'repriced' | undefined
  const receipt = await client.waitForTransactionReceipt({
    hash,
    onReplaced: ({ reason }) => {
      replacementReason = reason
    },
  })

  if (replacementReason && replacementReason !== 'repriced') {
    throw new TransactionReceiptError('The submitted transaction was cancelled or replaced.')
  }
  if (receipt.status !== 'success') {
    throw new TransactionReceiptError('The submitted transaction reverted.')
  }
  return receipt
}
