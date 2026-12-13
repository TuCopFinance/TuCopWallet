import Logger from 'src/utils/Logger'
import { sleep } from 'src/utils/sleep'
import { Hash, keccak256, TransactionNotFoundError } from 'viem'

const TAG = 'viem/signAndBroadcast'
const LOOKUP_ATTEMPTS = 3
const LOOKUP_DELAY_MS = 1000

interface Signer {
  signTransaction: (request: any) => Promise<`0x${string}`>
  sendRawTransaction: (args: { serializedTransaction: `0x${string}` }) => Promise<Hash>
}

interface TransactionReader {
  getTransaction: (args: { hash: Hash }) => Promise<unknown>
}

// Signs locally, so the hash is known before the broadcast. When the broadcast
// call fails, asks the node for that hash. Rethrows the broadcast error only
// when the node answers that it does not have the transaction (nothing left
// the phone). If the node has it, or cannot be asked, resolves the hash and
// the caller's receipt wait decides between success and pending.
export async function signAndBroadcast(
  wallet: Signer,
  reader: TransactionReader,
  request: unknown
): Promise<Hash> {
  const signed = await wallet.signTransaction(request)
  const hash = keccak256(signed)
  try {
    await wallet.sendRawTransaction({ serializedTransaction: signed })
    return hash
  } catch (error) {
    let notFound = false
    for (let attempt = 0; attempt < LOOKUP_ATTEMPTS; attempt++) {
      try {
        await reader.getTransaction({ hash })
        Logger.warn(TAG, 'Broadcast call failed but the node has the transaction', hash)
        return hash
      } catch (lookupError) {
        notFound = lookupError instanceof TransactionNotFoundError
        if (attempt < LOOKUP_ATTEMPTS - 1) await sleep(LOOKUP_DELAY_MS)
      }
    }
    if (notFound) throw error
    Logger.warn(TAG, 'Broadcast failed and the node could not be asked; outcome unknown', hash)
    return hash
  }
}
