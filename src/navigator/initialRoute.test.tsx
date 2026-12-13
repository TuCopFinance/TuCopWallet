import { PincodeType } from 'src/account/reducer'
import { getInitialRoute } from 'src/navigator/initialRoute'
import { Screens } from 'src/navigator/Screens'

jest.mock('src/config', () => ({
  ...jest.requireActual('src/config'),
  ONBOARDING_FEATURES_ENABLED: { CloudBackup: false },
}))

describe('initialRoute', () => {
  const defaultArgs: Parameters<typeof getInitialRoute>[0] = {
    language: 'en',
    pincodeType: PincodeType.CustomPin,
    acceptedTerms: true,
    onboardingCompleted: false,
    lastOnboardingStepScreen: Screens.SignInWithEmail,
  }
  it('returns language if no language set', () => {
    expect(getInitialRoute({ ...defaultArgs, language: null })).toEqual(Screens.Language)
  })
  it('returns welcome if terms not accepted', () => {
    expect(getInitialRoute({ ...defaultArgs, acceptedTerms: false })).toEqual(Screens.Welcome)
  })
  it('returns welcome if no pincode', () => {
    expect(getInitialRoute({ ...defaultArgs, pincodeType: PincodeType.Unset })).toEqual(
      Screens.Welcome
    )
  })
  it('returns home if onboarding done', () => {
    expect(getInitialRoute({ ...defaultArgs, onboardingCompleted: true })).toEqual(
      Screens.TabNavigator
    )
  })
  it('otherwise returns last onboarding screen', () => {
    expect(getInitialRoute({ ...defaultArgs })).toEqual(Screens.SignInWithEmail)
  })
  it('returns the phrase screen when a restore was killed after the PIN and before the wallet was saved', () => {
    expect(
      getInitialRoute({
        ...defaultArgs,
        lastOnboardingStepScreen: Screens.EnableBiometry,
        choseToRestoreAccount: true,
        walletAddress: null,
      })
    ).toEqual(Screens.ImportWallet)
  })
  it('keeps the last onboarding screen once the restored wallet is saved', () => {
    expect(
      getInitialRoute({
        ...defaultArgs,
        choseToRestoreAccount: true,
        walletAddress: '0x0000000000000000000000000000000000007e57',
      })
    ).toEqual(Screens.SignInWithEmail)
  })
  it('never sends a killed restore home or to the PIN screen', () => {
    const route = getInitialRoute({
      ...defaultArgs,
      lastOnboardingStepScreen: Screens.PincodeSet,
      choseToRestoreAccount: true,
    })
    expect(route).toEqual(Screens.ImportWallet)
  })
})
