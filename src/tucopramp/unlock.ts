import { CANCELLED_PIN_INPUT, getPassword } from 'src/pincode/authentication'
import { setNextPinPrompt } from 'src/pincode/pinPrompt'
import Logger from 'src/utils/Logger'
import { getKeychainAccounts } from 'src/web3/contracts'
import { UNLOCK_DURATION } from 'src/web3/consts'

const TAG = 'tucopramp/unlock'

// The ramp screens sign as soon as they open. Asking for the PIN before
// opening one keeps a cancelled PIN where the user was, instead of leaving a
// half-loaded form behind. Resolves false when the PIN is cancelled or the
// wallet cannot be unlocked; never throws. `reason` is the subtitle of the PIN
// screen, set only when that screen is about to open.
export async function unlockWallet(
  walletAddress: string | null | undefined,
  reason?: string
): Promise<boolean> {
  if (!walletAddress) return false
  try {
    const keychainAccounts = await getKeychainAccounts()
    if (keychainAccounts.isUnlocked(walletAddress)) return true
    if (reason) setNextPinPrompt({ subtitle: reason })
    let password: string
    try {
      password = await getPassword(walletAddress)
    } finally {
      // A cached PIN opens no screen: drop the prompt so it never reaches a
      // later, unrelated PIN screen.
      if (reason) setNextPinPrompt(null)
    }
    await keychainAccounts.unlock(walletAddress, password, UNLOCK_DURATION)
    return true
  } catch (err) {
    if (err !== CANCELLED_PIN_INPUT) Logger.warn(TAG, 'wallet unlock failed', err)
    return false
  }
}
