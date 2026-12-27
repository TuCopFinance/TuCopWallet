import locales from 'locales'
import { AppState, Platform } from 'react-native'
import DeviceInfo from 'react-native-device-info'
import InAppReview from 'react-native-in-app-review'
import * as Keychain from 'react-native-keychain'
import { findBestLanguageTag } from 'react-native-localize'
import { eventChannel } from 'redux-saga'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AppEvents } from 'src/analytics/Events'
import { HooksEnablePreviewOrigin } from 'src/analytics/types'
import {
  Actions,
  OpenDeepLink,
  OpenUrlAction,
  SetAppState,
  androidMobileServicesAvailabilityChecked,
  appLock,
  inAppReviewRequested,
  openDeepLink,
  setAppState,
  setPublicConfig,
  setSupportedBiometryType,
} from 'src/app/actions'
import { publicAppConfig } from 'src/app/publicConfig'
import {
  getLastTimeBackgrounded,
  getPublicAppConfig,
  getRequirePinOnAppOpen,
  googleMobileServicesAvailableSelector,
  huaweiMobileServicesAvailableSelector,
  inAppReviewLastInteractionTimestampSelector,
  sentryNetworkErrorsSelector,
} from 'src/app/selectors'
import { CeloNewsConfig } from 'src/celoNews/types'
import { DEFAULT_APP_LANGUAGE, isE2EEnv } from 'src/config'
import { navigateToDeposit, redirectGatedRampDeepLink } from 'src/fiatExchanges/rampEntry'
import { FiatAccountSchemaCountryOverrides } from 'src/fiatconnect/types'
import { initI18n } from 'src/i18n'
import {
  allowOtaTranslationsSelector,
  currentLanguageSelector,
  otaTranslationsAppVersionSelector,
} from 'src/i18n/selectors'
import { navigate, navigateHome, navigateHomeWithNotice } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { redirectTurnedOffDeepLink } from 'src/navigator/serviceDeepLinks'
import { StackParamList } from 'src/navigator/types'
import { handleEnableHooksPreviewDeepLink } from 'src/positions/saga'
import { allowHooksPreviewSelector } from 'src/positions/selectors'
import { Actions as SendActions } from 'src/send/actions'
import { handlePaymentDeeplink } from 'src/send/utils'
import { getFeatureGate, patchUpdateStatsigUser, setupOverridesFromLaunchArgs } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { swapSuccess } from 'src/swap/slice'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { SentryTransactionHub } from 'src/sentry/SentryTransactionHub'
import { SentryTransaction } from 'src/sentry/SentryTransactions'
import Logger from 'src/utils/Logger'
import { ensureError } from 'src/utils/ensureError'
import { isDeepLink, navigateToURI } from 'src/utils/linking'
import { safely } from 'src/utils/safely'
import { ONE_DAY_IN_MILLIS } from 'src/utils/time'
import { isWalletConnectEnabled } from 'src/walletConnect/saga'
import {
  handleWalletConnectDeepLink,
  isWalletConnectDeepLink,
} from 'src/walletConnect/walletConnect'
import { walletAddressSelector } from 'src/web3/selectors'
import {
  all,
  call,
  cancelled,
  put,
  select,
  spawn,
  take,
  takeEvery,
  takeLatest,
} from 'typed-redux-saga'
import { parse } from 'url'
import {
  isPhoneVerificationEnabled,
  PHONE_VERIFICATION_SCREENS,
} from 'src/verify/phoneVerificationEnabled'

const TAG = 'app/saga'

// There are cases, when user will put the app into `background` state,
// but we do not want to lock it immeditely. Here are some examples:
// case 1: User switches to SMS app to copy verification text
// case 2: User gets a permission request dialog
//    (which will put an app into `background` state until dialog disappears).
const DO_NOT_LOCK_PERIOD = 30000 // 30 sec

// REVIEW_INTERVAL is the time between app review prompts
const REVIEW_INTERVAL = ONE_DAY_IN_MILLIS * 120 // 120 days

// Work that's done before other sagas are initalized
// Be mindful to not put long blocking tasks here
export function* appInit() {
  const allowOtaTranslations = yield* select(allowOtaTranslationsSelector)
  const otaTranslationsAppVersion = yield* select(otaTranslationsAppVersionSelector)
  const language = yield* select(currentLanguageSelector)
  const bestLanguage = findBestLanguageTag(Object.keys(locales))?.languageTag

  yield* all([
    call([AppAnalytics, 'init']),
    call(
      initI18n,
      language || bestLanguage || DEFAULT_APP_LANGUAGE,
      allowOtaTranslations,
      otaTranslationsAppVersion
    ),
  ])

  SentryTransactionHub.startTransaction(SentryTransaction.app_init_saga)

  // This step is important if the user is offline and unable to fetch remote
  // config values, we can use the persisted value instead of an empty one
  const sentryNetworkErrors = yield* select(sentryNetworkErrorsSelector)
  Logger.setNetworkErrors(sentryNetworkErrors)

  const supportedBiometryType = yield* call(Keychain.getSupportedBiometryType)
  yield* put(setSupportedBiometryType(supportedBiometryType))

  // setup statsig overrides from launch args. Originally added for Detox E2E
  // tests; also enabled in any debug build so internal dogfooders / WRI
  // smoke-testers can flip specific gates per simulator launch via:
  //   xcrun simctl launch <device> <bundle> -statsigGateOverrides 'gate=true'
  // Release builds intentionally ignore launch-arg overrides so a real user
  // can never coerce the app into a different feature surface.
  if (isE2EEnv || __DEV__) {
    setupOverridesFromLaunchArgs()
  }
}

// Check the availability of Google Mobile Services and Huawei Mobile Services, an alternative to
// that ships with Huawei phones which do not have GMS. Log and report the result to analytics.
// Note: On iOS, this will be a no-op.
export function* checkAndroidMobileServicesSaga() {
  if (Platform.OS !== 'android') {
    return
  }

  // Check to see if Google Mobile Services (i.e. Google Play Services) are available on this device.
  let googleIsAvailable: boolean | undefined
  try {
    googleIsAvailable = yield* call([DeviceInfo, DeviceInfo.hasGms])
    Logger.info(TAG, 'Result of check for Google Mobile Services', googleIsAvailable)
  } catch (e) {
    Logger.error(TAG, 'Error in check for Google Mobile Services', e)
  }

  // Check to see if Huawei Mobile Services are available on this device.
  let huaweiIsAvailable: boolean | undefined
  try {
    huaweiIsAvailable = yield* call([DeviceInfo, DeviceInfo.hasHms])
    Logger.info(TAG, `Result of check for Huawei Mobile Services`, huaweiIsAvailable)
  } catch (e) {
    Logger.error(TAG, `Error in check for Huawei Mobile Services`, e)
  }

  // Check if the availability status has changed. If so, log an analytics events.
  // When this is first run, the status in the state tree will be undefined, ensuring this event is
  // fired at least once for each client.
  const updated =
    googleIsAvailable !== (yield* select(googleMobileServicesAvailableSelector)) ||
    huaweiIsAvailable !== (yield* select(huaweiMobileServicesAvailableSelector))

  if (updated) {
    AppAnalytics.track(AppEvents.android_mobile_services_checked, {
      googleIsAvailable,
      huaweiIsAvailable,
    })
  }

  yield* put(androidMobileServicesAvailabilityChecked(googleIsAvailable, huaweiIsAvailable))
}

export interface RemoteConfigValues {
  celoEducationUri: string | null
  dappListApiUrl: string | null
  inviteRewardsVersion: string
  walletConnectV2Enabled: boolean
  logPhoneNumberTypeEnabled: boolean
  pincodeUseExpandedBlocklist: boolean
  allowOtaTranslations: boolean
  sentryTracesSampleRate: number
  sentryNetworkErrors: string[]
  maxNumRecentDapps: number
  dappsWebViewEnabled: boolean
  fiatConnectCashInEnabled: boolean
  fiatConnectCashOutEnabled: boolean
  fiatAccountSchemaCountryOverrides: FiatAccountSchemaCountryOverrides
  coinbasePayEnabled: boolean
  showSwapMenuInDrawerMenu: boolean
  maxSwapSlippagePercentage: number
  networkTimeoutSeconds: number
  celoNews: CeloNewsConfig
  priceImpactWarningThreshold: number
}

export function* appRemoteFeatureFlagSaga() {
  // Firebase Remote Config was removed; feature flags now come from Statsig
  // (see appRemoteFeatureFlagSaga's replacement in the Statsig client init).
  // The persisted RemoteConfigValues slice keeps its defaults from
  // REMOTE_CONFIG_VALUES_DEFAULTS.
}

function parseValue(value: string) {
  if (['true', 'false'].indexOf(value) >= 0) {
    return value === 'true'
  }
  const number = parseFloat(value)
  if (!isNaN(number)) {
    return number
  }
  return value
}

// Parses the query string into an object. Only works with built-in strings, booleans and numbers.
function convertQueryToScreenParams(query: string) {
  const decodedParams = new URLSearchParams(decodeURIComponent(query))
  const params: { [key: string]: any } = {}
  decodedParams.forEach((value, key) => {
    params[key] = parseValue(value)
  })
  return params
}

// Routes that no longer exist but may still arrive in old notifications.
const LEGACY_SCREEN_REDIRECTS: Record<string, Screens> = {
  TabWallet: Screens.MyMoney,
}

const TAB_SCREENS: Screens[] = [
  Screens.TabHome,
  Screens.TabSwap,
  Screens.TabInvest,
  Screens.TabActivity,
]

// Routes whose params cannot come from a notification deep link.
const SCREENS_REQUIRING_PARAMS: Screens[] = [
  Screens.SendConfirmAddress,
  Screens.SendSelectToken,
  Screens.EarnBeforeDeposit,
  Screens.EarnWithdrawChoose,
  Screens.EarnEnterAmount,
  Screens.EarnConfirmationScreen,
  Screens.EarnPoolInfoScreen,
  Screens.SwapEnterAmount,
  Screens.SwapReview,
  Screens.GoldSellReceive,
  Screens.MarranitoWithdrawReview,
  Screens.NeeruVaultDetail,
  Screens.NeeruManagePosition,
  Screens.NeeruWithdrawChoose,
  Screens.NeeruWithdrawReview,
  // Donation steps open only from the Inicio card, behind its campaign gate.
  Screens.EarthquakeDonationIntro,
  Screens.EarthquakeDonationAmount,
  Screens.EarthquakeDonationReview,
  Screens.EarthquakeDonationSuccessScreen,
]

// Onboarding steps that only make sense inside onboarding.
const ONBOARDING_ONLY_SCREENS: Screens[] = [
  Screens.Welcome,
  Screens.PincodeSet,
  Screens.EnableBiometry,
  Screens.ProtectWallet,
  Screens.OnboardingRecoveryPhrase,
  Screens.ImportWallet,
  Screens.ImportWalletProgress,
  Screens.WalletRestored,
  Screens.ChooseYourAdventure,
  Screens.StoreWipeRecoveryScreen,
]

export function* handleDeepLink(action: OpenDeepLink) {
  const { deepLink } = action
  const { isSecureOrigin } = action
  Logger.debug(TAG, 'Handling deep link', deepLink)

  const walletAddress = yield* select(walletAddressSelector)
  if (!walletAddress) {
    Logger.warn(TAG, 'No wallet address found in store; ignoring deep link')
    captureBusinessError(new Error('no_wallet_address_for_deep_link'), {
      feature: 'deep_link',
      provider: 'internal',
      action: 'dispatch',
      errorCode: 'no_wallet',
    })
    return
  }

  try {
    Logger.debug(TAG, '🔍 Verificando si es WalletConnect deep link:', deepLink)
    const isWCDeepLink = isWalletConnectDeepLink(deepLink)
    Logger.debug(TAG, '🔍 Es WalletConnect deep link?', isWCDeepLink)

    if (isWCDeepLink) {
      Logger.debug(TAG, '✅ Procesando WalletConnect deep link')
      yield* call(handleWalletConnectDeepLink, deepLink)
      return
    }

    Logger.debug(TAG, '📝 Procesando deep link regular')
    const rawParams = parse(deepLink)
    if (rawParams.path) {
      const pathParts = rawParams.path.split('/')
      const pathStartsWith = pathParts[1].split('?')[0]
      // Only log detailed paramters (fullPath and query) for allowed paths. This is a security precaution so we
      // don't accidentally log sensitive information on new deeplinks. 'jumpstart' is specifically excluded
      const pathStartsWithAllowList = [
        'pay',
        'cashIn',
        'bidali',
        'cash-in-success',
        'cash-in-failure',
        'openScreen',
        'share',
        'hooks',
      ]
      AppAnalytics.track(AppEvents.handle_deeplink, {
        pathStartsWith: pathParts[1].split('?')[0],
        fullPath: pathStartsWithAllowList.includes(pathStartsWith) ? rawParams.pathname : null,
        query: pathStartsWithAllowList.includes(pathStartsWith) ? rawParams.query : null,
      })
      if (rawParams.path.startsWith('/pay')) {
        const handled = yield* call(handlePaymentDeeplink, deepLink)
        if (!handled) {
          navigateHomeWithNotice('invalidLink')
        }
      } else if (rawParams.path === '/cashIn') {
        navigateToDeposit()
      } else if (rawParams.pathname === '/bidali') {
        navigateHome()
      } else if (rawParams.path.startsWith('/cash-in-success')) {
        // Some providers append transaction information to the redirect links so can't check for strict equality
        navigate(Screens.RampReturnResult)
      } else if (rawParams.path.startsWith('/cash-in-failure')) {
        navigateHomeWithNotice('rampFailed')
      } else if (isSecureOrigin && rawParams.pathname === '/openScreen' && rawParams.query) {
        // The isSecureOrigin is important. We don't want it to be possible to fire this deep link from outside
        // of our own notifications for security reasons.
        const params = convertQueryToScreenParams(rawParams.query)
        if (params.screen && LEGACY_SCREEN_REDIRECTS[params.screen]) {
          params.screen = LEGACY_SCREEN_REDIRECTS[params.screen]
        }
        if (
          params.screen === Screens.TabNavigator &&
          params.initialScreen &&
          !TAB_SCREENS.includes(params.initialScreen as Screens)
        ) {
          params.initialScreen = Screens.TabHome
        }
        // Ramp screens honour their Statsig gates: a notification for a ramp
        // that is now off lands on the chooser (or home) instead.
        if (
          !Object.values(Screens).includes(params.screen as Screens) ||
          (PHONE_VERIFICATION_SCREENS.includes(params.screen) && !isPhoneVerificationEnabled()) ||
          SCREENS_REQUIRING_PARAMS.includes(params.screen as Screens) ||
          ONBOARDING_ONLY_SCREENS.includes(params.screen as Screens)
        ) {
          // A route that no longer exists (e.g. an old notification), or phone
          // verification while it is turned off
          navigateHome()
        } else if (
          !redirectTurnedOffDeepLink(params.screen) &&
          !redirectGatedRampDeepLink(params.screen, params)
        ) {
          navigate(params.screen as keyof StackParamList, params)
        }
      } else if (
        (yield* select(allowHooksPreviewSelector)) &&
        rawParams.pathname === '/hooks/enablePreview'
      ) {
        yield* call(handleEnableHooksPreviewDeepLink, deepLink, HooksEnablePreviewOrigin.Deeplink)
      } else {
        navigateHomeWithNotice('invalidLink')
      }
    }
  } catch (error) {
    // safely() at the takeLatest layer would swallow this silently. Ship it
    // to Sentry so unroutable / malformed / handler-crashing deep links
    // surface, tagged by the first path segment (jumpstart, pay, cashIn,
    // etc.) so the fingerprint groups by dispatch target instead of by
    // dapp URL. The path itself is on the analytics event; no PII beyond
    // that lands in Sentry via the extra field.
    Logger.warn(TAG, 'Deep link dispatch failed')
    let pathHint = 'unknown'
    try {
      const parsed = parse(deepLink)
      if (parsed.path) pathHint = parsed.path.split('/')[1] ?? 'unknown'
    } catch {
      // parse can throw on malformed URLs; leave pathHint = 'unknown'
    }
    captureBusinessError(error, {
      feature: 'deep_link',
      provider: 'internal',
      action: 'dispatch',
      errorCode: `path_${pathHint}`,
      extra: { pathHint },
    })
    navigateHomeWithNotice('invalidLink')
  }
}

function* watchDeepLinks() {
  yield* takeLatest(Actions.OPEN_DEEP_LINK, safely(handleDeepLink))
}

export function* handleOpenUrl(action: OpenUrlAction) {
  const { url, openExternal, isSecureOrigin } = action
  const walletConnectEnabled: boolean = yield* call(isWalletConnectEnabled, url)
  Logger.debug(TAG, 'Handling url', url)
  if (isDeepLink(url) || (walletConnectEnabled && isWalletConnectDeepLink(url))) {
    // Handle celo links directly, this avoids showing the "Open with App" sheet on Android
    yield* call(handleDeepLink, openDeepLink(url, isSecureOrigin))
  } else if (/^https?:\/\//i.test(url) === true && !openExternal) {
    // We display http or https links using our in app browser, unless openExternal is forced
    navigate(Screens.WebViewScreen, { uri: url })
  } else {
    // Fallback
    yield* call(navigateToURI, url)
  }
}

function* watchOpenUrl() {
  yield* takeEvery(Actions.OPEN_URL, safely(handleOpenUrl))
}

function createAppStateChannel() {
  return eventChannel((emit: any) => {
    const appStateListener = AppState.addEventListener('change', emit)

    return () => {
      appStateListener.remove()
    }
  })
}

function* watchAppState() {
  Logger.debug(`${TAG}@monitorAppState`, 'Starting monitor app state saga')
  const appStateChannel = yield* call(createAppStateChannel)
  while (true) {
    try {
      const newState = (yield* take(appStateChannel)) as string
      Logger.debug(`${TAG}@monitorAppState`, `App changed state: ${newState}`)
      yield* put(setAppState(newState))
    } catch (err) {
      const error = ensureError(err)
      AppAnalytics.track(AppEvents.app_state_error, { error: error.message })
      Logger.error(`${TAG}@monitorAppState`, `App state Error`, error)
    } finally {
      if (yield* cancelled()) {
        appStateChannel.close()
      }
    }
  }
}

export function* handleSetAppState(action: SetAppState) {
  const requirePinOnAppOpen = yield* select(getRequirePinOnAppOpen)
  const lastTimeBackgrounded = yield* select(getLastTimeBackgrounded)
  const isPassedDoNotLockPeriod = Date.now() - lastTimeBackgrounded > DO_NOT_LOCK_PERIOD
  const isAppActive = action.state === 'active'

  if (requirePinOnAppOpen && isPassedDoNotLockPeriod && isAppActive) {
    yield* put(appLock())
  }

  if (isAppActive) {
    // Force a statsig refresh by updating the user object
    yield* call(patchUpdateStatsigUser)
  }
}

export function* requestInAppReview() {
  const walletAddress = yield* select(walletAddressSelector)
  // Quick return if no wallet address or the device does not support in app review
  if (
    !walletAddress ||
    !InAppReview.isAvailable() ||
    !getFeatureGate(StatsigFeatureGates.APP_REVIEW)
  )
    return

  const lastInteractionTimestamp = yield* select(inAppReviewLastInteractionTimestampSelector)
  const now = Date.now()

  // If the last interaction was less than a quarter year ago or null
  if (!lastInteractionTimestamp || now - lastInteractionTimestamp >= REVIEW_INTERVAL) {
    try {
      // If we call InAppReview.RequestInAppReview and there wasn't an error
      // Update the last interaction timestamp and send analytics
      yield* call(InAppReview.RequestInAppReview)
      yield* put(inAppReviewRequested(now))
      AppAnalytics.track(AppEvents.in_app_review_impression)
    } catch (err) {
      const error = ensureError(err)
      Logger.error(TAG, `Error while calling InAppReview.RequestInAppReview`, error)
      AppAnalytics.track(AppEvents.in_app_review_error, { error: error.message })
    }
  }
}

function* watchAppReview() {
  // Triggers on successful payment, swap, or rewards claim
  yield* takeLatest([SendActions.SEND_PAYMENT_SUCCESS, swapSuccess], safely(requestInAppReview))
}

// Initializes the public configuration for the app.
export function* initializePublicConfig() {
  Logger.debug(TAG, 'Initializing public configuration')

  // Check if we already have a public config
  const existingConfig = yield* select(getPublicAppConfig)

  if (!existingConfig) {
    // No existing config, use the default one
    yield* put(setPublicConfig(publicAppConfig))
    Logger.debug(TAG, 'Public configuration initialized')
  } else {
    Logger.debug(TAG, 'Public configuration already exists')
  }
}

export function* appSaga() {
  yield* spawn(watchDeepLinks)
  yield* spawn(watchOpenUrl)
  yield* spawn(watchAppState)
  yield* takeLatest(Actions.SET_APP_STATE, safely(handleSetAppState))
  yield* spawn(watchAppReview)

  // Initialize public configuration on app startup
  yield* call(initializePublicConfig)
}
