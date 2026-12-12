import { ONBOARDING_FEATURES_ENABLED } from 'src/config'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'
import { Screens } from 'src/navigator/Screens'

// Phone verification is off in production builds (.env.mainnet leaves
// PhoneVerification out of ONBOARDING_FEATURES_ENABLED). Every entry point
// outside onboarding checks this too, so the screens are never shown.
export function isPhoneVerificationEnabled(): boolean {
  return !!ONBOARDING_FEATURES_ENABLED[ToggleableOnboardingFeatures.PhoneVerification]
}

export const PHONE_VERIFICATION_SCREENS: string[] = [
  Screens.VerificationStartScreen,
  Screens.VerificationCodeInputScreen,
  Screens.LinkPhoneNumber,
  Screens.KeylessBackupPhoneInput,
  Screens.KeylessBackupPhoneCodeInput,
]
