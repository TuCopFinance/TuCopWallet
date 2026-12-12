import { CANCELLED_PIN_INPUT, getPassword } from 'src/pincode/authentication'
import Logger from 'src/utils/Logger'
import { getKeychainAccounts } from 'src/web3/contracts'
import { UNLOCK_DURATION } from 'src/web3/consts'

const TAG = 'tucopramp/unlock'

// The ramp screens sign as soon as they open. Asking for the PIN before
// opening one keeps a cancelled PIN where the user was, instead of leaving a
// half-loaded form behind. Resolves false when the PIN is cancelled or the
// wallet cannot be unlocked; never throws.
export async function unlockWallet(walletAddress: string | null | undefined): Promise<boolean> {
  if (!walletAddress) return false
  try {
    const keychainAccounts = await getKeychainAccounts()
    if (keychainAccounts.isUnlocked(walletAddress)) return true
    await keychainAccounts.unlock(walletAddress, await getPassword(walletAddress), UNLOCK_DURATION)
    return true
  } catch (err) {
    if (err !== CANCELLED_PIN_INPUT) Logger.warn(TAG, 'wallet unlock failed', err)
    return false
  }
}
