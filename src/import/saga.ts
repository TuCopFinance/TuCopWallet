import { Task } from '@redux-saga/types'
import { Actions as AccountActions, setBackupCompleted } from 'src/account/actions'
import { initializeAccountSaga } from 'src/account/saga'
import { accountToRecoverSelector, recoveringFromStoreWipeSelector } from 'src/account/selectors'
import { showError } from 'src/alert/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AppEvents, OnboardingEvents } from 'src/analytics/Events'
import { ErrorMessages } from 'src/app/ErrorMessages'
import {
  clearStoredMnemonic,
  countMnemonicWords,
  generateKeysFromMnemonic,
  storeMnemonic,
} from 'src/backup/utils'
import {
  Actions,
  ImportBackupPhraseAction,
  importBackupPhraseFailure,
  importBackupPhraseSuccess,
  ImportPhraseCheckAction,
  importPhraseCheckResult,
  importPhraseCommitFailure,
} from 'src/import/actions'
import { pendingImport } from 'src/import/pendingImport'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { goToNextOnboardingScreen, onboardingPropsSelector } from 'src/onboarding/steps'
import { FetchedTokenBalance, fetchTokenBalancesForAddress } from 'src/tokens/saga'
import Logger from 'src/utils/Logger'
import {
  invalidMnemonicWords,
  normalizeMnemonic,
  suggestMnemonicCorrections,
  validateMnemonic,
} from 'src/utils/account'
import { privateKeyToAddress } from 'src/utils/address'
import { ensureError } from 'src/utils/ensureError'
import { safely } from 'src/utils/safely'
import { clearAccount } from 'src/web3/actions'
import { getKeychainAccounts } from 'src/web3/contracts'
import { addAccountFromPrivateKey, assignAccountFromPrivateKey } from 'src/web3/saga'
import {
  call,
  cancel,
  delay,
  fork,
  join,
  put,
  race,
  select,
  spawn,
  takeEvery,
  takeLeading,
} from 'typed-redux-saga'

const TAG = 'import/saga'

export const MAX_BALANCE_CHECK_TASKS = 5
export const MNEMONIC_AUTOCORRECT_TIMEOUT = 5000 // ms

export function* importBackupPhraseSaga({ phrase, useEmptyWallet }: ImportBackupPhraseAction) {
  Logger.debug(TAG + '@importBackupPhraseSaga', 'Importing backup phrase')
  try {
    const normalizedPhrase = normalizeMnemonic(phrase)
    const phraseIsValid = validateMnemonic(normalizedPhrase)
    const invalidWords = phraseIsValid ? [] : invalidMnemonicWords(normalizedPhrase)

    if (!phraseIsValid) {
      AppAnalytics.track(OnboardingEvents.wallet_import_phrase_invalid, {
        wordCount: countMnemonicWords(normalizedPhrase),
        invalidWordCount: invalidWords?.length,
      })
    }

    // If the given mnemonic phrase is invalid, spend up to 5 seconds trying to correct it.
    // A balance check happens before the phrase is returned, so if the phrase was autocorrected,
    // we do not need to check the balance again later in this method.
    // If useEmptyWallet is true, skip this step. It only helps find non-empty wallets.
    let mnemonic = phraseIsValid ? normalizedPhrase : undefined
    let checkedBalance = false
    if (!phraseIsValid && !useEmptyWallet) {
      try {
        const { correctedPhrase, timeout } = yield* race({
          correctedPhrase: call(attemptBackupPhraseCorrection, normalizedPhrase),
          timeout: delay(MNEMONIC_AUTOCORRECT_TIMEOUT),
        })
        if (correctedPhrase) {
          Logger.info(TAG + '@importBackupPhraseSaga', 'Using suggested mnemonic autocorrection')
          // there is a bug with 'race' in typed-redux-saga, so we need to hard cast the result
          // https://github.com/agiledigital/typed-redux-saga/issues/43#issuecomment-1259706876
          mnemonic = correctedPhrase as unknown as string
          checkedBalance = true
        } else {
          Logger.info(
            TAG + '@importBackupPhraseSaga',
            `Backup phrase autocorrection ${timeout ? 'timed out' : 'failed'}`
          )
          AppAnalytics.track(OnboardingEvents.wallet_import_phrase_correction_failed, {
            timeout: timeout !== undefined,
          })
        }
      } catch (err) {
        const error = ensureError(err)
        Logger.error(
          TAG + '@importBackupPhraseSaga',
          `Encountered an error trying to correct a phrase`,
          error
        )
        AppAnalytics.track(OnboardingEvents.wallet_import_phrase_correction_failed, {
          timeout: false,
          error: error.message,
        })
      }
    }

    // If the input phrase was invalid, and the correct phrase could not be found automatically,
    // report an error to the user.
    if (mnemonic === undefined) {
      Logger.warn(TAG + '@importBackupPhraseSaga', 'Invalid mnemonic')
      if (invalidWords !== undefined && invalidWords.length > 0) {
        yield* put(
          showError(ErrorMessages.INVALID_WORDS_IN_BACKUP_PHRASE, null, {
            invalidWords: invalidWords.join(', '),
          })
        )
      } else {
        yield* put(showError(ErrorMessages.INVALID_BACKUP_PHRASE))
      }
      yield* put(importBackupPhraseFailure())
      return
    }

    const { privateKey } = yield* call(generateKeysFromMnemonic, mnemonic)
    if (!privateKey) {
      throw new Error('Failed to convert mnemonic to hex')
    }

    // Check that the provided mnemonic derives an account with at least some balance. If the wallet
    // is empty, and useEmptyWallet is not true, display a warning to the user before they continue.
    if (!useEmptyWallet && !checkedBalance) {
      const backupAccount = privateKeyToAddress(privateKey)
      if (!(yield* call(walletHasBalance, backupAccount))) {
        yield* put(importBackupPhraseSuccess())
        AppAnalytics.track(OnboardingEvents.wallet_import_zero_balance, {
          account: backupAccount,
        })
        navigate(Screens.ImportWallet, { clean: false, showZeroBalanceModal: true })
        return
      }
    }

    const account: string | null = yield* call(assignAccountFromPrivateKey, privateKey, mnemonic)
    if (!account) {
      throw new Error('Failed to assign account from private key')
    }

    // Set key in phone's secure store
    yield* call(storeMnemonic, mnemonic, account)
    // Set backup complete so user isn't prompted to do backup flow
    yield* put(setBackupCompleted())

    const recoveringFromStoreWipe = yield* select(recoveringFromStoreWipeSelector)
    if (recoveringFromStoreWipe) {
      AppAnalytics.track(AppEvents.redux_store_recovery_success, { account })
    }
    AppAnalytics.track(OnboardingEvents.wallet_import_success)
    if (!(yield* call(initializeAccountSaga))) {
      // Already on AccountSetupFailureScreen; its retry finishes the restore.
      yield* put(importBackupPhraseFailure())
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
    Logger.error(TAG + '@importBackupPhraseSaga', 'Error importing backup phrase', error)
    yield* put(showError(ErrorMessages.IMPORT_BACKUP_FAILED))
    yield* put(importBackupPhraseFailure())
    AppAnalytics.track(OnboardingEvents.wallet_import_error, { error: error.message })
  }
}

// Uses suggestMnemonicCorrections to generate valid mnemonic phrases that are likely given the
// invalid phrase that the user entered. Checks the balance of any phrase the generator suggests
// before returning it. If the wallet has non-zero balance, then we are be very confident that its
// the account the user was actually trying to restore. Otherwise, this method does not return any
// suggested correction.
function* attemptBackupPhraseCorrection(mnemonic: string) {
  // Counter of how many suggestions have been tried and a list of tasks for ongoing balance checks.
  let counter = 0
  let tasks: { index: number; suggestion: string; task: Task; done: boolean }[] = []
  for (const suggestion of suggestMnemonicCorrections(mnemonic)) {
    AppAnalytics.track(OnboardingEvents.wallet_import_phrase_correction_attempt)

    Logger.info(
      TAG + '@attemptBackupPhraseCorrection',
      `Checking account balance on suggestion #${++counter}`
    )
    const { privateKey } = yield* call(generateKeysFromMnemonic, suggestion)
    if (!privateKey) {
      Logger.error(TAG + '@attemptBackupPhraseCorrection', 'Failed to convert mnemonic to hex')
      continue
    }

    // Push a new check wallet balance task onto the list of running tasks.
    // If our list of tasks is full, wait for at least one to finish.
    tasks.push({
      index: counter,
      suggestion,
      task: yield* fork(walletHasBalance, privateKeyToAddress(privateKey)),
      done: false,
    })
    if (tasks.length >= MAX_BALANCE_CHECK_TASKS) {
      yield* race(tasks.map(({ task }) => join(task)))
    }

    // Check the results of any balance check tasks. Prune any that have finished, and leave those
    // that are still running. If any return a positive result, cancel remaining tasks and return.
    for (const task of tasks) {
      const result = task.task.result()
      if (result === undefined) {
        continue
      }
      // Erase the task to mark that it has been checked.
      task.done = true

      if (result) {
        Logger.info(
          TAG + '@attemptBackupPhraseCorrection',
          `Found correction phrase with balance in attempt ${task.index}`
        )
        AppAnalytics.track(OnboardingEvents.wallet_import_phrase_correction_success, {
          attemptNumber: task.index,
        })
        // Cancel any remaining tasks.
        yield* cancel(tasks.map(({ task }) => task))
        return task.suggestion
      }
    }
    tasks = tasks.filter((task) => !task.done)
  }
  return undefined
}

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
    yield* put(setBackupCompleted())

    const recoveringFromStoreWipe = yield* select(recoveringFromStoreWipeSelector)
    if (recoveringFromStoreWipe) {
      AppAnalytics.track(AppEvents.redux_store_recovery_success, { account })
    }
    AppAnalytics.track(OnboardingEvents.wallet_import_success)
    const initialized = yield* call(initializeAccountSaga)
    // The phrase is in secure storage now; keep the restored account so the retry on
    // AccountSetupFailureScreen initializes this same wallet instead of creating a new one.
    pendingImport.clear()
    if (!initialized) {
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

export function* watchImportBackupPhrase() {
  yield* takeLeading(Actions.IMPORT_BACKUP_PHRASE, safely(importBackupPhraseSaga))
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
  yield* spawn(watchImportBackupPhrase)
  yield* spawn(watchImportPhrase)
}
