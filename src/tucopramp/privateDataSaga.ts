import { call, put, select, take } from 'typed-redux-saga'
import { removeStoredItem, retrieveStoredItem, storeItem } from 'src/storage/keychain'
import { forgetIdentityLimit } from 'src/tucopramp/identityLimit'
import { offrampSavedPayoutProfilesSelector, userProfileSelector } from 'src/tucopramp/selectors'
import { privateDataRestored, SavedPayoutProfile } from 'src/tucopramp/slice'
import { setTucoprampPrivateDataInKeychain } from 'src/tucopramp/privateDataTransform'
import { MeResponse } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'tucopramp/privateData'
export const TUCOPRAMP_PRIVATE_DATA_KEY = 'TUCOPRAMP_PRIVATE_DATA'

// Set by wallet removal so the watcher below cannot write the copy back
// before the app restarts.
let privateDataCleared = false

const isTucoprampAction = (action: { type?: unknown }) =>
  typeof action.type === 'string' && action.type.startsWith('tucopramp/')

// Wallet removal step. Safe to run again: removing a missing item is a no-op.
export function* clearTucoprampPrivateData() {
  privateDataCleared = true
  // A wallet set up next on this phone must not wait out the removed one's limit.
  forgetIdentityLimit()
  // Stays true: the flush that follows removal must not write the profiles,
  // whatever order the state reset runs in.
  setTucoprampPrivateDataInKeychain(true)
  yield* call(removeStoredItem, TUCOPRAMP_PRIVATE_DATA_KEY)
}

interface StoredPrivateData {
  account: string
  userProfile: MeResponse | null
  savedPayoutProfiles: SavedPayoutProfile[]
}

function* readKeychain(account: string) {
  const raw = yield* call(retrieveStoredItem, TUCOPRAMP_PRIVATE_DATA_KEY)
  if (!raw) return null
  const stored = JSON.parse(raw) as StoredPrivateData
  // The keychain outlives a reinstall on iOS: never hand one wallet's data to another.
  if (stored.account !== account) {
    yield* call(removeStoredItem, TUCOPRAMP_PRIVATE_DATA_KEY)
    return null
  }
  return stored
}

// Runs after REHYDRATE. Moves the buyer profile and the saved payout
// profiles to the keychain (merging an older plaintext copy just rehydrated),
// and keeps the keychain copy up to date. The persist transform drops both
// from the redux-persist file only once the keychain holds them.
export function* tucoprampPrivateDataSaga() {
  // Starts once per app run, before any wallet removal in that run.
  privateDataCleared = false
  let account = yield* select(walletAddressSelector)
  while (!account) {
    yield* take('*')
    account = yield* select(walletAddressSelector)
  }

  let stored: StoredPrivateData | null
  try {
    stored = yield* call(readKeychain, account)
  } catch (err) {
    Logger.warn(TAG, 'Could not read the keychain copy')
    return
  }

  let written: string | null = null
  while (true) {
    if (privateDataCleared) return
    if ((yield* select(walletAddressSelector)) !== account) {
      setTucoprampPrivateDataInKeychain(false)
      return
    }
    const userProfile = yield* select(userProfileSelector)
    const savedPayoutProfiles = yield* select(offrampSavedPayoutProfilesSelector)
    const data: StoredPrivateData =
      written === null
        ? {
            account,
            userProfile: userProfile ?? stored?.userProfile ?? null,
            savedPayoutProfiles: savedPayoutProfiles.length
              ? savedPayoutProfiles
              : (stored?.savedPayoutProfiles ?? []),
          }
        : { account, userProfile, savedPayoutProfiles }
    const value = JSON.stringify(data)
    if (value === written) {
      yield* take(isTucoprampAction)
      continue
    }
    try {
      yield* call(storeItem, { key: TUCOPRAMP_PRIVATE_DATA_KEY, value })
    } catch (err) {
      Logger.warn(TAG, 'Could not write the keychain copy')
      setTucoprampPrivateDataInKeychain(false)
      return
    }
    if (written === null) {
      setTucoprampPrivateDataInKeychain(true)
      // Always changes the slice, so redux-persist rewrites it without the plaintext copy.
      yield* put(
        privateDataRestored({
          userProfile: data.userProfile,
          savedPayoutProfiles: data.savedPayoutProfiles,
        })
      )
    }
    written = value
  }
}
