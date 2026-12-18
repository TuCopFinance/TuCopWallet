import { BIOMETRY_TYPE } from 'react-native-keychain'
import { createSelector } from 'reselect'
import { initializeAccount } from 'src/account/actions'
import {
  choseToRestoreAccountSelector,
  recoveringFromStoreWipeSelector,
} from 'src/account/selectors'
import { phoneNumberVerifiedSelector, supportedBiometryTypeSelector } from 'src/app/selectors'
import { ONBOARDING_FEATURES_ENABLED } from 'src/config'
import * as NavigationService from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import {
  onboardingCompleted,
  updateLastOnboardingScreen,
  updateStatsigAndNavigate,
} from 'src/onboarding/actions'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'
import { store } from 'src/redux/store'

const END_OF_ONBOARDING_SCREENS = [
  Screens.TabHome,
  Screens.ChooseYourAdventure,
  Screens.WalletRestored,
]

interface NavigatorFunctions {
  navigate: typeof NavigationService.navigate
  popToScreen: typeof NavigationService.popToScreen
  finishOnboarding: (
    screen: keyof StackParamList,
    params?: StackParamList[keyof StackParamList]
  ) => void
  navigateClearingStack: typeof NavigationService.navigateClearingStack
}

interface GetStepInfoProps {
  firstScreenInStep: Screens
  navigator: NavigatorFunctions
  dispatch: (action: any) => void
  props: OnboardingProps
}

export interface OnboardingProps {
  recoveringFromStoreWipe: boolean
  choseToRestoreAccount: boolean | undefined
  supportedBiometryType: BIOMETRY_TYPE | null
  skipVerification: boolean
  numberAlreadyVerifiedCentrally: boolean
  showCloudAccountBackupRestore: boolean
  showCloudAccountBackupSetup: boolean
  skipProtectWallet: boolean
}

/**
 * Helper function to determine where onboarding starts.
 */
export function firstOnboardingScreen({
  recoveringFromStoreWipe,
  choseToRestoreAccount = false,
}: {
  recoveringFromStoreWipe: boolean
  choseToRestoreAccount?: boolean
}): Screens.ImportSelect | Screens.ImportWallet | Screens.PincodeSet {
  const cloudBackup = ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackup]
  if (recoveringFromStoreWipe) {
    return cloudBackup ? Screens.ImportSelect : Screens.ImportWallet
  }
  // Restore asks for the phrase first and the PIN after it. The cloud backup restore keeps
  // its original order (PIN first).
  if (choseToRestoreAccount && !cloudBackup) {
    return Screens.ImportWallet
  }
  return Screens.PincodeSet
}

/**
 * This function should return all the information needed to determine what the next step in onboarding is
 * for any given step in onboarding.
 *
 * @param state
 * @returns OnboardingProps
 */
export const onboardingPropsSelector = createSelector(
  [
    recoveringFromStoreWipeSelector,
    choseToRestoreAccountSelector,
    supportedBiometryTypeSelector,
    phoneNumberVerifiedSelector,
  ],
  (
    recoveringFromStoreWipe,
    choseToRestoreAccount,
    supportedBiometryType,
    numberAlreadyVerifiedCentrally
  ) => {
    const showCloudAccountBackupRestore =
      ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackup]

    const skipVerification =
      !ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.PhoneVerification]

    const showCloudAccountBackupSetup =
      ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackup] &&
      ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackupSetupInOnboarding]

    const skipProtectWallet =
      !ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.ProtectWallet]

    return {
      recoveringFromStoreWipe,
      choseToRestoreAccount,
      supportedBiometryType: ONBOARDING_FEATURES_ENABLED[
        ToggleableOnboardingFeatures.EnableBiometry
      ]
        ? supportedBiometryType
        : null,
      skipVerification,
      numberAlreadyVerifiedCentrally,
      showCloudAccountBackupRestore,
      showCloudAccountBackupSetup,
      skipProtectWallet,
    }
  }
)

export const QUIZ_ONBOARDING_STEP = 'BackupQuizOnboarding'

type RegistrationStepScreen =
  | Screens.ImportWallet
  | Screens.EnableBiometry
  | Screens.ProtectWallet
  | Screens.OnboardingRecoveryPhrase
  | typeof QUIZ_ONBOARDING_STEP

/**
 * Step shown in the onboarding progress bar. PIN, loading and result screens have no step.
 */
export function getRegistrationStep(
  screen: RegistrationStepScreen,
  props: Pick<OnboardingProps, 'choseToRestoreAccount' | 'supportedBiometryType'>
): { step: number; totalSteps: number } | null {
  const withBiometry = !!props.supportedBiometryType
  const steps: RegistrationStepScreen[] = props.choseToRestoreAccount
    ? [Screens.ImportWallet, ...(withBiometry ? [Screens.EnableBiometry as const] : [])]
    : [
        ...(withBiometry ? [Screens.EnableBiometry as const] : []),
        Screens.ProtectWallet,
        Screens.OnboardingRecoveryPhrase,
        QUIZ_ONBOARDING_STEP,
      ]
  const index = steps.indexOf(screen)
  return index === -1 ? null : { step: index + 1, totalSteps: steps.length }
}

/**
 * Traverses through the directed graph of onboarding navigate, navigateClearingStack, and navigateHome calls
 * and count the number of screens until the given screen and the total number
 */
export function getOnboardingStepValues(screen: Screens, onboardingProps: OnboardingProps) {
  const firstScreen = firstOnboardingScreen({
    recoveringFromStoreWipe: onboardingProps.recoveringFromStoreWipe,
  })

  let stepCounter = 1 // will increment this up to the onboarding step the user is on
  let totalCounter = 1
  let reachedStep = false // tracks whether we have reached the step the user is on in onboarding, and we can stop incrementing stepCounter
  let currentScreen: Screens = firstScreen // pointer that we will update when simulating navigation through the onboarding screens to calculate "step" and "totalSteps"

  const nextStepAndCount: typeof NavigationService.navigate = (...args) => {
    // dummy navigation function to help determine what onboarding step the user is on, without triggering side effects like actually cycling them back through the first few onboarding screens
    const [nextScreen] = args
    if (!END_OF_ONBOARDING_SCREENS.includes(nextScreen)) {
      // changed 02/10/2025
      // to show Step 1 of 1 in the onboarding screen
      // totalCounter++
      totalCounter = 1
      if (currentScreen === screen) {
        reachedStep = true
      }
      if (!reachedStep) {
        stepCounter++
      }
    }
    currentScreen = nextScreen
  }

  const finishOnboarding = (nextScreen: Screens) => {
    currentScreen = nextScreen
  }

  while (!END_OF_ONBOARDING_SCREENS.includes(currentScreen)) {
    const stepInfo = _getStepInfo({
      firstScreenInStep: currentScreen,
      navigator: {
        navigate: nextStepAndCount,
        popToScreen: () => {
          // no-op
        },
        finishOnboarding,
        navigateClearingStack: nextStepAndCount,
      },
      dispatch: () => {
        // no-op
      },
      props: onboardingProps,
    })
    if (!stepInfo) {
      throw new Error(`No step info found for ${currentScreen}.`)
    }
    stepInfo?.next()
  }

  return {
    totalSteps: totalCounter,
    step: stepCounter,
  }
}

export function goToNextOnboardingScreen({
  firstScreenInCurrentStep,
  onboardingProps,
}: {
  firstScreenInCurrentStep: Screens
  onboardingProps: OnboardingProps
}) {
  const stepInfo = _getStepInfo({
    firstScreenInStep: firstScreenInCurrentStep,
    navigator: {
      navigate: NavigationService.navigate,
      popToScreen: NavigationService.popToScreen,
      finishOnboarding: (screen, params) => {
        store.dispatch(onboardingCompleted())
        store.dispatch(updateLastOnboardingScreen(screen))
        store.dispatch(updateStatsigAndNavigate(screen, params))
      },
      navigateClearingStack: NavigationService.navigateClearingStack,
    },
    dispatch: store.dispatch,
    props: onboardingProps,
  })
  stepInfo?.next()
}

/**
 * This function is used to determine what the next step is for each step in the onboarding flow and is the
 * source of truth for such info. New onboarding screens need to be handled by it.
 *
 * @param firstScreenInStep The first screen in the step that we are trying to get info for
 * @param navigator The navigator functions to use (from NavigationService for actually navigating, or custom functions for calculating onboarding step)
 * @param dispatch The dispatch function
 * @param props The onboarding props aka all of the customer state that we need to determine what the next step is
 * @returns
 */
function _getStepInfo({ firstScreenInStep, navigator, dispatch, props }: GetStepInfoProps) {
  const { navigate, popToScreen, finishOnboarding } = navigator
  const {
    recoveringFromStoreWipe,
    choseToRestoreAccount,
    supportedBiometryType,
    skipVerification,
    numberAlreadyVerifiedCentrally,
    showCloudAccountBackupRestore,
    showCloudAccountBackupSetup,
    skipProtectWallet,
  } = props

  function wrapNavigate<RouteName extends keyof StackParamList>(
    ...args: NavigationService.NavigateParams<RouteName>
  ) {
    const [screen] = args
    navigate(...args)
    dispatch(updateLastOnboardingScreen(screen))
  }

  const navigateImportOrImportSelect = () => {
    if (props.showCloudAccountBackupRestore) {
      wrapNavigate(Screens.ImportSelect)
    } else {
      wrapNavigate(Screens.ImportWallet)
    }
  }

  switch (firstScreenInStep) {
    case Screens.PincodeSet:
      return {
        next: () => {
          if (supportedBiometryType !== null) {
            wrapNavigate(Screens.EnableBiometry)
          } else if (choseToRestoreAccount && !showCloudAccountBackupRestore) {
            // The phrase was checked before the PIN; restore it now.
            navigate(Screens.ImportWalletProgress, { phase: 'restoring' })
          } else if (choseToRestoreAccount) {
            popToScreen(Screens.Welcome)
            navigateImportOrImportSelect()
          } else if (showCloudAccountBackupSetup) {
            dispatch(initializeAccount())

            // changed 02/10/2025
            // Originally this go to the step where the user can sign in with email
            // wrapNavigate(Screens.SignInWithEmail, {
            //   keylessBackupFlow: KeylessBackupFlow.Setup,
            //   origin: KeylessBackupOrigin.Onboarding,
            // })

            // BYPASS: Go directly to AccountKeyEducation instead of SignInWithEmail
            wrapNavigate(Screens.AccountKeyEducation, {
              origin: 'cabOnboarding',
            })
          } else {
            dispatch(initializeAccount())
            if (skipProtectWallet) {
              finishOnboarding(Screens.ChooseYourAdventure)
            } else {
              wrapNavigate(Screens.ProtectWallet)
            }
          }
        },
      }
    case Screens.EnableBiometry:
      return {
        next: () => {
          if (choseToRestoreAccount && !showCloudAccountBackupRestore) {
            navigate(Screens.ImportWalletProgress, { phase: 'restoring' })
          } else if (choseToRestoreAccount) {
            navigateImportOrImportSelect()
          } else if (showCloudAccountBackupSetup) {
            dispatch(initializeAccount())

            // changed 02/10/2025
            // Originally this go to the step where the user can sign in with email
            // wrapNavigate(Screens.SignInWithEmail, {
            //   keylessBackupFlow: KeylessBackupFlow.Setup,
            //   origin: KeylessBackupOrigin.Onboarding,
            // })

            // BYPASS: Go directly to AccountKeyEducation instead of SignInWithEmail
            wrapNavigate(Screens.AccountKeyEducation, {
              origin: 'cabOnboarding',
            })
          } else {
            dispatch(initializeAccount())
            if (skipProtectWallet) {
              finishOnboarding(Screens.ChooseYourAdventure)
            } else {
              wrapNavigate(Screens.ProtectWallet)
            }
          }
        },
      }
    case Screens.ImportSelect:
      return {
        next: () => {
          if (skipVerification || numberAlreadyVerifiedCentrally) {
            finishOnboarding(Screens.ChooseYourAdventure)
          } else {
            // DO NOT CLEAR NAVIGATION STACK HERE - breaks restore flow on initial app open in native-stack v6
            wrapNavigate(Screens.LinkPhoneNumber)
          }
        },
      }
    case Screens.SignInWithEmail:
      return {
        next: () => {
          if (skipVerification || numberAlreadyVerifiedCentrally) {
            finishOnboarding(Screens.ChooseYourAdventure)
          } else {
            // DO NOT CLEAR NAVIGATION STACK HERE - breaks restore flow on initial app open in native-stack v6
            wrapNavigate(Screens.VerificationStartScreen)
          }
        },
      }
    case Screens.ImportWallet:
      return {
        next: () => {
          if (skipVerification || numberAlreadyVerifiedCentrally) {
            finishOnboarding(Screens.WalletRestored, {
              origin: recoveringFromStoreWipe ? 'storeWipe' : 'import',
            })
          } else {
            // DO NOT CLEAR NAVIGATION STACK HERE - breaks restore flow on initial app open in native-stack v6
            wrapNavigate(Screens.VerificationStartScreen)
          }
        },
      }
    case Screens.LinkPhoneNumber:
    case Screens.VerificationStartScreen:
      return {
        next: () => {
          // initializeAccount is called in the middle of
          // the verification flow, so we don't need to call it here
          finishOnboarding(Screens.ChooseYourAdventure)
        },
      }
    case Screens.ProtectWallet:
      return {
        next: () => {
          if (skipVerification) {
            finishOnboarding(Screens.ChooseYourAdventure)
          } else {
            wrapNavigate(Screens.VerificationStartScreen)
          }
        },
      }
    case Screens.AccountKeyEducation:
      // changed 02/10/2025
      return {
        next: () => {
          if (skipVerification || numberAlreadyVerifiedCentrally) {
            finishOnboarding(Screens.ChooseYourAdventure)
          } else {
            wrapNavigate(Screens.VerificationStartScreen)
          }
        },
      }
    default:
      throw new Error(
        `No step info found for ${firstScreenInStep}. this step needs to be handled in _getStepInfo`
      )
  }
}
