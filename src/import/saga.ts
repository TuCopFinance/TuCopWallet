import { Actions as AccountActions, setBackupCompleted } from 'src/account/actions'
import { initializeAccountSaga } from 'src/account/saga'
import { accountToRecoverSelector, recoveringFromStoreWipeSelector } from 'src/account/selectors'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AppEvents, OnboardingEvents } from 'src/analytics/Events'
import { clearStoredMnemonic, generateKeysFromMnemonic, storeMnemonic } from 'src/backup/utils'
import {
  Actions,
  importBackupPhraseSuccess,
  ImportPhraseCheckAction,
  importPhraseCheckResult,
  importPhraseCommitFailure,
} from 'src/import/actions'
import { pendingImport } from 'src/import/pendingImport'
import { Screens } from 'src/navigator/Screens'
import { goToNextOnboardingScreen, onboardingPropsSelector } from 'src/onboarding/steps'
import { FetchedTokenBalance, fetchTokenBalancesForAddress } from 'src/tokens/saga'
import Logger from 'src/utils/Logger'
import { normalizeMnemonic, validateMnemonic } from 'src/utils/account'
import { privateKeyToAddress } from 'src/utils/address'
import { ensureError } from 'src/utils/ensureError'
import { safely } from 'src/utils/safely'
import { clearAccount } from 'src/web3/actions'
import { getKeychainAccounts } from 'src/web3/contracts'
import { addAccountFromPrivateKey } from 'src/web3/saga'
import { call, put, select, spawn, takeEvery, takeLeading } from 'typed-redux-saga'

const TAG = 'import/saga'

// The phrase comes from pendingImport. It never travels in an action, and errors
// are logged by message only.
function* derivePendingAddress() {
  const phrase = pendingImport.get()
  if (!phrase) {
    return null
  }
  const mnemonic = normalizeMnemonic(phrase)
  if (!validateMnemonic(mnemonic)) {
    throw new Error('Invalid mnemonic')
  }
  const { privateKey } = yield* call(generateKeysFromMnemonic, mnemonic)
  if (!privateKey) {
    throw new Error('Failed to convert mnemonic to hex')
  }
  return { mnemonic, privateKey, address: privateKeyToAddress(privateKey).toLowerCase() }
}

// In store-wipe recovery only the phrase of the account kept on this phone is accepted.
function* isOtherWalletThanStoreWipeAccount(address: string) {
  if (!(yield* select(recoveringFromStoreWipeSelector))) {
    return false
  }
  const expected = yield* select(accountToRecoverSelector)
  return !!expected && expected.toLowerCase() !== address
}

/**
 * First half of the restore: derives the address and looks up its balance.
 * Writes nothing to the keychain.
 */
export function* importPhraseCheckSaga({ useEmptyWallet }: ImportPhraseCheckAction) {
  try {
    const derived = yield* call(derivePendingAddress)
    if (!derived) {
      yield* put(importPhraseCheckResult({ status: 'missingPhrase' }))
      return
    }
    const { address } = derived
    if (yield* call(isOtherWalletThanStoreWipeAccount, address)) {
      AppAnalytics.track(OnboardingEvents.wallet_import_error, {
        error: 'store_wipe_address_mismatch',
      })
      yield* put(importPhraseCheckResult({ status: 'wrongWallet', address }))
      return
    }
    const recoveringFromStoreWipe = yield* select(recoveringFromStoreWipeSelector)
    if (!useEmptyWallet && !recoveringFromStoreWipe) {
      if (!(yield* call(walletHasBalance, address))) {
        AppAnalytics.track(OnboardingEvents.wallet_import_zero_balance, { account: address })
        yield* put(importPhraseCheckResult({ status: 'zeroBalance', address }))
        return
      }
    }
    yield* put(importPhraseCheckResult({ status: 'found', address }))
  } catch (err) {
    const error = ensureError(err)
    Logger.error(TAG + '@importPhraseCheckSaga', `Error checking backup phrase: ${error.message}`)
    AppAnalytics.track(OnboardingEvents.wallet_import_error, { error: error.message })
    yield* put(importPhraseCheckResult({ status: 'checkFailed' }))
  }
}

function* removeAccountCreatedInThisRun(address: string, mnemonicStored: boolean) {
  // Never undo the account a store-wipe recovery is bringing back.
  const recoveringFromStoreWipe = yield* select(recoveringFromStoreWipeSelector)
  const accountToRecover = yield* select(accountToRecoverSelector)
  if (recoveringFromStoreWipe && accountToRecover?.toLowerCase() === address.toLowerCase()) {
    Logger.warn(TAG + '@removeAccountCreatedInThisRun', 'Kept the store-wipe account')
    return
  }
  try {
    const keychainAccounts = yield* call(getKeychainAccounts)
    yield* call([keychainAccounts, keychainAccounts.removeAccount], address)
    if (mnemonicStored) {
      yield* call(clearStoredMnemonic)
    }
    yield* put(clearAccount())
  } catch (err) {
    Logger.error(
      TAG + '@removeAccountCreatedInThisRun',
      `Could not undo the new account: ${ensureError(err).message}`
    )
  }
}

/**
 * Second half of the restore: stores the key and the phrase and finishes onboarding.
 * Safe to retry: a key already in the keychain for the same address is reused, and on
 * failure only an entry created by this run is removed, never one that existed before.
 */
export function* importPhraseCommitSaga() {
  let createdAddress: string | null = null
  let mnemonicStoredInThisRun = false
  try {
    const derived = yield* call(derivePendingAddress)
    if (!derived) {
      yield* put(importPhraseCheckResult({ status: 'missingPhrase' }))
      return
    }
    const { mnemonic, privateKey, address } = derived
    if (yield* call(isOtherWalletThanStoreWipeAccount, address)) {
      yield* put(importPhraseCheckResult({ status: 'wrongWallet', address }))
      return
    }

    const { account, created } = yield* call(addAccountFromPrivateKey, privateKey)
    if (created) {
      createdAddress = account
    }

    yield* call(storeMnemonic, mnemonic, account)
    mnemonicStoredInThisRun = createdAddress !== null
    // The phrase is in secure storage now; a retry on AccountSetupFailureScreen does not need it.
    pendingImport.clear()
    yield* put(setBackupCompleted())

    const recoveringFromStoreWipe = yield* select(recoveringFromStoreWipeSelector)
    if (recoveringFromStoreWipe) {
      AppAnalytics.track(AppEvents.redux_store_recovery_success, { account })
    }
    AppAnalytics.track(OnboardingEvents.wallet_import_success)
    // On failure keep the restored account so the retry on AccountSetupFailureScreen
    // initializes this same wallet instead of creating a new one.
    if (!(yield* call(initializeAccountSaga))) {
      return
    }

    const onboardingProps = yield* select(onboardingPropsSelector)
    yield* call(goToNextOnboardingScreen, {
      firstScreenInCurrentStep: Screens.ImportWallet,
      onboardingProps,
    })
    yield* put(importBackupPhraseSuccess())
  } catch (err) {
    const error = ensureError(err)
    Logger.error(TAG + '@importPhraseCommitSaga', `Error restoring wallet: ${error.message}`)
    if (createdAddress) {
      yield* call(removeAccountCreatedInThisRun, createdAddress, mnemonicStoredInThisRun)
    }
    AppAnalytics.track(OnboardingEvents.wallet_import_error, { error: error.message })
    yield* put(importPhraseCommitFailure())
  }
}

export function clearPendingImport() {
  pendingImport.clear()
}

/**
 * Check if the given address has a non-zero balance.
 */
export function* walletHasBalance(address: string) {
  Logger.debug(TAG + '@walletHasBalance', 'Checking account balance')
  const tokenBalances: FetchedTokenBalance[] = yield* call(fetchTokenBalancesForAddress, address)
  return tokenBalances.filter((token) => token.balance !== '0').length > 0
}

export function* watchImportPhrase() {
  yield* takeLeading(Actions.IMPORT_PHRASE_CHECK, safely(importPhraseCheckSaga))
  yield* takeLeading(Actions.IMPORT_PHRASE_COMMIT, safely(importPhraseCommitSaga))
  yield* takeEvery(
    [AccountActions.CANCEL_CREATE_OR_RESTORE_ACCOUNT, AccountActions.CLEAR_STORED_ACCOUNT],
    clearPendingImport
  )
}

export function* importSaga() {
  yield* spawn(watchImportPhrase)
}
