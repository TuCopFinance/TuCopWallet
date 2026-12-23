import { Platform } from 'react-native'
import DeviceInfo from 'react-native-device-info'
import {
  Actions,
  ClearStoredAccountAction,
  ClearStoredAccountStep,
  clearStoredAccountFailed,
  clearStoredAccountSucceeded,
  InitializeAccountAction,
  initializeAccountSuccess,
  saveSignedMessage,
} from 'src/account/actions'
import { choseToRestoreAccountSelector } from 'src/account/selectors'
import { updateAccountRegistration } from 'src/account/updateAccountRegistration'
import { walletRemovalStatus } from 'src/account/walletRemovalStatus'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import { phoneNumberVerificationCompleted } from 'src/app/actions'
import { inviterAddressSelector } from 'src/app/selectors'
import { clearStoredMnemonic } from 'src/backup/utils'
import { currentLanguageSelector } from 'src/i18n/selectors'
import { navigate, navigateClearingStack, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { userLocationDataSelector } from 'src/networkInfo/selectors'
import {
  Actions as OnboardingActions,
  UpdateStatsigAndNavigateAction,
} from 'src/onboarding/actions'
import {
  removeAccountLocally,
  retrieveSignedMessage,
  storeSignedMessage,
} from 'src/pincode/authentication'
import { goToNextOnboardingScreen, onboardingPropsSelector } from 'src/onboarding/steps'
import { persistor } from 'src/redux/store'
import { patchUpdateStatsigUser } from 'src/statsig'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { clearTucoprampPrivateData } from 'src/tucopramp/privateDataSaga'
import Logger from 'src/utils/Logger'
import { ensureError } from 'src/utils/ensureError'
import { parsePhoneNumber } from 'src/utils/phoneNumbers'
import { safely } from 'src/utils/safely'
import { clearStoredAccounts } from 'src/web3/KeychainAccounts'
import { getKeychainAccounts } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import { getOrCreateAccount, getWalletAddress, unlockAccount } from 'src/web3/saga'
import { walletAddressSelector } from 'src/web3/selectors'
import { call, put, select, spawn, take, takeLeading } from 'typed-redux-saga'
const TAG = 'account/saga'

export const SENTINEL_MIGRATE_COMMENT = '__CELO_MIGRATE_TX__'

export function* clearStoredAccountSaga({ account }: ClearStoredAccountAction) {
  let step: ClearStoredAccountStep = 'removeAccountLocally'
  try {
    yield* call(removeAccountLocally, account)
    step = 'clearStoredMnemonic'
    yield* call(clearStoredMnemonic)
    step = 'resetAnalytics'
    yield* call(AppAnalytics.reset)
    step = 'clearStoredAccounts'
    yield* call(clearStoredAccounts)
    step = 'clearTucoprampPrivateData'
    yield* call(clearTucoprampPrivateData)
    step = 'flushPersistedState'
    yield* call(persistor.flush)
  } catch (error) {
    Logger.error(TAG + '@clearStoredAccount', `Error while removing account at ${step}`, error)
    yield* put(clearStoredAccountFailed(step))
    walletRemovalStatus.emit({ status: 'failed', step })
    return
  }
  // The removal screen shows the result and restarts the app from its "Listo" button.
  yield* put(clearStoredAccountSucceeded())
  walletRemovalStatus.emit({ status: 'succeeded' })
}

/**
 * Returns false when it failed; it has then already navigated to AccountSetupFailureScreen,
 * so callers must not navigate again.
 */
export function* initializeAccountSaga(action?: InitializeAccountAction) {
  Logger.debug(TAG + '@initializeAccountSaga', 'Creating account')
  try {
    AppAnalytics.track(OnboardingEvents.initialize_account_start)
    yield* call(getOrCreateAccount)
    yield* call(generateSignedMessage)

    const choseToRestoreAccount = yield* select(choseToRestoreAccountSelector)
    if (choseToRestoreAccount) {
      yield* call(handlePreviouslyVerifiedPhoneNumber)
    }

    Logger.debug(TAG + '@initializeAccountSaga', 'Account creation success')
    yield* put(initializeAccountSuccess())
    const inviterAddress = yield* select(inviterAddressSelector)
    AppAnalytics.track(OnboardingEvents.initialize_account_complete, {
      inviterAddress,
    })
    if (action?.finishRestore) {
      const onboardingProps = yield* select(onboardingPropsSelector)
      yield* call(goToNextOnboardingScreen, {
        firstScreenInCurrentStep: Screens.ImportWallet,
        onboardingProps,
      })
    }
    return true
  } catch (err) {
    const error = ensureError(err)
    Logger.error(TAG, 'Failed to initialize account', error)
    captureBusinessError(error, {
      feature: 'onboarding',
      provider: 'internal',
      action: 'initialize_account',
    })
    AppAnalytics.track(OnboardingEvents.initialize_account_error, { error: error.message })
    navigateClearingStack(Screens.AccountSetupFailureScreen)
    return false
  }
}

function* handlePreviouslyVerifiedPhoneNumber() {
  const address = yield* select(walletAddressSelector)

  try {
    const signedMessage = yield* call(retrieveSignedMessage)
    const queryParams = new URLSearchParams({
      clientPlatform: Platform.OS,
      clientVersion: DeviceInfo.getVersion(),
    }).toString()

    const response = yield* call(fetch, `${networkConfig.lookupAddressUrl}?${queryParams}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        authorization: `${networkConfig.authHeaderIssuer} ${address}:${signedMessage}`,
      },
    })

    const result = yield* call([response, 'json'])
    if (response.ok && result.data?.phoneNumbers) {
      // if phoneNumbers length is 0, there are no verified numbers so do nothing
      if (result.data.phoneNumbers.length > 0) {
        const lastVerifiedNumber = result.data.phoneNumbers[result.data.phoneNumbers.length - 1]
        const phoneDetails = yield* call(parsePhoneNumber, lastVerifiedNumber)
        if (phoneDetails) {
          yield* put(
            phoneNumberVerificationCompleted(
              phoneDetails.e164Number,
              phoneDetails.countryCode ? `+${phoneDetails.countryCode}` : null
            )
          )
        } else {
          throw new Error('Could not parse verified phone number')
        }
      }
    } else {
      throw new Error(`Lookup failed: ${response.status} - ${JSON.stringify(result)}`)
    }
  } catch (error) {
    Logger.warn(
      `${TAG}@importBackupPhraseSaga`,
      `Failed to lookup and store verified phone numbers for this wallet address`,
      error
    )
  }
}

export function* generateSignedMessage() {
  try {
    const keychainAccounts = yield* call(getKeychainAccounts)
    const address = yield* select(walletAddressSelector)
    if (!address) {
      throw new Error('No address found')
    }

    yield* call(unlockAccount, address)
    const viemAccount = yield* call([keychainAccounts, 'getViemAccount'], address)
    if (!viemAccount) {
      // This should never happen
      throw new Error('Viem account not found')
    }

    const signedTypedMessage = yield* call(
      [viemAccount, 'signTypedData'],
      networkConfig.setRegistrationPropertiesAuth
    )

    yield* call(storeSignedMessage, signedTypedMessage)
    yield* put(saveSignedMessage())
  } catch (error) {
    throw error
  }
}

export function* handleUpdateAccountRegistration() {
  const signedMessage = yield* call(retrieveSignedMessage)
  if (!signedMessage) {
    // ensures backwards compatibility - this should happen only for updating the
    // fcm token when an existing user updates the app and the signed message is
    // not yet generated
    Logger.warn(
      `${TAG}@handleUpdateAccountRegistration`,
      'Tried to update account registration without signed message'
    )
    return
  }

  const address = yield* select(walletAddressSelector)
  const appVersion = DeviceInfo.getVersion()
  const language = yield* select(currentLanguageSelector)
  const country = yield* select(userLocationDataSelector)

  try {
    yield* call(updateAccountRegistration, address, signedMessage, {
      appVersion,
      ...(language && { language }),
      ...(country?.countryCodeAlpha2 && { country: country?.countryCodeAlpha2 }),
    })
  } catch (error) {
    Logger.error(
      `${TAG}@handleUpdateAccountRegistration`,
      'Unable to update account registration',
      error
    )
  }
}

export function* updateStatsigAndNavigate(action: UpdateStatsigAndNavigateAction) {
  // Wait for wallet address to exist before updating statsig user
  yield* call(getWalletAddress)
  yield* call(patchUpdateStatsigUser)
  if (action.screen === Screens.TabHome) {
    navigateHome()
  } else if (action.screen === Screens.WalletRestored) {
    // Nothing to go back to once the wallet is restored.
    navigateClearingStack(
      Screens.WalletRestored,
      action.params as StackParamList[Screens.WalletRestored]
    )
  } else {
    navigate(action.screen)
  }
}

export function* watchUpdateStatsigAndNavigate() {
  yield* takeLeading(
    OnboardingActions.UPDATE_STATSIG_AND_NAVIGATE,
    safely(updateStatsigAndNavigate)
  )
}

export function* watchClearStoredAccount() {
  // takeLeading so "Reintentar" after a failure runs the removal again.
  yield* takeLeading(Actions.CLEAR_STORED_ACCOUNT, clearStoredAccountSaga)
}

export function* watchInitializeAccount() {
  yield* takeLeading(Actions.INITIALIZE_ACCOUNT, safely(initializeAccountSaga))
}

export function* watchSignedMessage() {
  yield* take(Actions.SAVE_SIGNED_MESSAGE)
  yield* call(handleUpdateAccountRegistration)
}

export function* accountSaga() {
  yield* spawn(watchUpdateStatsigAndNavigate)
  yield* spawn(watchClearStoredAccount)
  yield* spawn(watchInitializeAccount)
  yield* spawn(watchSignedMessage)
}
