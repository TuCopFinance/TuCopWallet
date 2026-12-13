import { BIOMETRY_TYPE } from 'react-native-keychain'
import { Screens } from 'src/navigator/Screens'
import { getRegistrationStep, QUIZ_ONBOARDING_STEP } from 'src/onboarding/steps'

jest.mock('src/redux/store', () => ({ store: { dispatch: jest.fn() } }))

const create = { choseToRestoreAccount: false, supportedBiometryType: BIOMETRY_TYPE.FACE_ID }
const createNoBiometry = { choseToRestoreAccount: false, supportedBiometryType: null }
const restore = { choseToRestoreAccount: true, supportedBiometryType: BIOMETRY_TYPE.FACE_ID }
const restoreNoBiometry = { choseToRestoreAccount: true, supportedBiometryType: null }

describe('getRegistrationStep', () => {
  it('counts 4 steps when creating with biometry', () => {
    expect(getRegistrationStep(Screens.EnableBiometry, create)).toEqual({ step: 1, totalSteps: 4 })
    expect(getRegistrationStep(Screens.ProtectWallet, create)).toEqual({ step: 2, totalSteps: 4 })
    expect(getRegistrationStep(Screens.OnboardingRecoveryPhrase, create)).toEqual({
      step: 3,
      totalSteps: 4,
    })
    expect(getRegistrationStep(QUIZ_ONBOARDING_STEP, create)).toEqual({ step: 4, totalSteps: 4 })
  })

  it('counts 3 steps when creating without biometry', () => {
    expect(getRegistrationStep(Screens.EnableBiometry, createNoBiometry)).toBeNull()
    expect(getRegistrationStep(Screens.ProtectWallet, createNoBiometry)).toEqual({
      step: 1,
      totalSteps: 3,
    })
    expect(getRegistrationStep(QUIZ_ONBOARDING_STEP, createNoBiometry)).toEqual({
      step: 3,
      totalSteps: 3,
    })
  })

  it('counts the import flow on its own', () => {
    expect(getRegistrationStep(Screens.ImportWallet, restore)).toEqual({ step: 1, totalSteps: 2 })
    expect(getRegistrationStep(Screens.EnableBiometry, restore)).toEqual({ step: 2, totalSteps: 2 })
    expect(getRegistrationStep(Screens.ProtectWallet, restore)).toBeNull()
    expect(getRegistrationStep(Screens.ImportWallet, restoreNoBiometry)).toEqual({
      step: 1,
      totalSteps: 1,
    })
  })

  it('never shows "step 2 of 1"', () => {
    for (const props of [create, createNoBiometry, restore, restoreNoBiometry]) {
      for (const screen of [
        Screens.ImportWallet,
        Screens.EnableBiometry,
        Screens.ProtectWallet,
        Screens.OnboardingRecoveryPhrase,
        QUIZ_ONBOARDING_STEP,
      ] as const) {
        const value = getRegistrationStep(screen, props) ?? { step: 0, totalSteps: 0 }
        expect(value.step).toBeLessThanOrEqual(value.totalSteps)
      }
    }
  })
})
