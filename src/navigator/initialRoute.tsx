import { PincodeType } from 'src/account/reducer'
import { ONBOARDING_FEATURES_ENABLED } from 'src/config'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'

export function getInitialRoute({
  language,
  acceptedTerms,
  pincodeType,
  onboardingCompleted,
  lastOnboardingStepScreen,
  choseToRestoreAccount = false,
  walletAddress = null,
}: {
  language: string | null
  acceptedTerms: boolean
  pincodeType: PincodeType
  onboardingCompleted: boolean
  lastOnboardingStepScreen: keyof StackParamList
  choseToRestoreAccount?: boolean
  walletAddress?: string | null
}) {
  // We maintain a few fail-safes here, but these ought to be handled correctly
  // by the onboarding steps logic.
  if (!language) {
    return Screens.Language
  } else if (!acceptedTerms || pincodeType === PincodeType.Unset) {
    return Screens.Welcome
  }
  if (onboardingCompleted) {
    return Screens.TabNavigator
  }
  // A restore can be killed after the PIN is set and before the wallet is saved. The phrase
  // only lived in memory, so the user types it again; the PIN is not asked to be set again.
  if (
    choseToRestoreAccount &&
    !walletAddress &&
    !ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.CloudBackup]
  ) {
    return Screens.ImportWallet
  }
  return lastOnboardingStepScreen
}
