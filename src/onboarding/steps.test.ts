import { BIOMETRY_TYPE } from 'react-native-keychain'
import { initializeAccount } from 'src/account/actions'
import { navigate, navigateClearingStack, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { updateStatsigAndNavigate } from 'src/onboarding/actions'
import {
  firstOnboardingScreen,
  getOnboardingStepValues,
  goToNextOnboardingScreen,
} from 'src/onboarding/steps'
import { store } from 'src/redux/store'
import { mockOnboardingProps } from 'test/values'
import { onboardingCompleted, updateLastOnboardingScreen } from 'src/onboarding/actions'

jest.mock('src/redux/store', () => ({ store: { dispatch: jest.fn() } }))
jest.mock('src/config', () => ({
  ...jest.requireActual('src/config'),
  ONBOARDING_FEATURES_ENABLED: { CloudBackup: false },
}))

const mockStore = jest.mocked(store)

describe('onboarding steps', () => {
  const newUserFlowWithEverythingEnabled = {
    onboardingProps: {
      ...mockOnboardingProps,
      skipVerification: false,
      supportedBiometryType: BIOMETRY_TYPE.FACE_ID,
      recoveringFromStoreWipe: false,
    },
    screens: [
      Screens.PincodeSet,
      Screens.EnableBiometry,
      Screens.ProtectWallet,
      Screens.VerificationStartScreen,
    ],
    name: 'newUserFlowWithEverythingEnabled',
    finalScreen: Screens.ChooseYourAdventure,
  }

  const newUserFlowWithEverythingDisabled = {
    onboardingProps: {
      ...mockOnboardingProps,
      skipVerification: true,
      supportedBiometryType: null,
      recoveringFromStoreWipe: false,
    },
    screens: [Screens.PincodeSet, Screens.ProtectWallet],
    name: 'newUserFlowWithEverythingDisabled',
    finalScreen: Screens.ChooseYourAdventure,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it.each([newUserFlowWithEverythingEnabled, newUserFlowWithEverythingDisabled])(
    'goToNextOnboardingScreen and getOnboardingStepValues work as expected for $name',
    ({ onboardingProps, screens, name, finalScreen }) => {
      // totalCounter is intentionally hardcoded to 1 in steps.ts
      // to show "Step 1 of 1" in the onboarding screen
      screens.forEach((screen, index) => {
        const { totalSteps } = getOnboardingStepValues(screen, onboardingProps)
        try {
          expect(totalSteps).toEqual(1)
        } catch (error) {
          throw new Error(
            `Expected totalSteps 1 but got ${totalSteps} for screen ${screen} in test ${name}`
          )
        }

        goToNextOnboardingScreen({ firstScreenInCurrentStep: screen, onboardingProps })

        // If we are on the last screen, we should navigate home
        // If we are not on the last screen, we should navigate to the next screen via navigate or navigateClearingStack
        if (index === screens.length - 1) {
          // eslint-disable-next-line jest/no-conditional-expect
          expect(mockStore.dispatch).toHaveBeenCalledWith(
            updateStatsigAndNavigate(finalScreen as keyof StackParamList)
          )
          // eslint-disable-next-line jest/no-conditional-expect
          expect(mockStore.dispatch).toHaveBeenCalledWith(onboardingCompleted())
        } else {
          try {
            // eslint-disable-next-line jest/no-conditional-expect
            expect(navigate).toHaveBeenCalledWith(screens[index + 1])
            // eslint-disable-next-line jest/no-conditional-expect
            expect(mockStore.dispatch).toHaveBeenCalledWith(
              updateLastOnboardingScreen(screens[index + 1] as keyof StackParamList)
            )
          } catch {
            // eslint-disable-next-line jest/no-conditional-expect
            expect(navigateClearingStack).toHaveBeenCalledWith(screens[index + 1])
            // eslint-disable-next-line jest/no-conditional-expect
            expect(mockStore.dispatch).toHaveBeenCalledWith(
              updateLastOnboardingScreen(screens[index + 1] as keyof StackParamList)
            )
          }
        }
      })
    }
  )

  describe('firstOnboardingScreen', () => {
    it('should return ImportWallet if recoveringFromStoreWipe is true and onboardingNameScreenEnabled is false', () => {
      const firstScreen = firstOnboardingScreen({
        recoveringFromStoreWipe: true,
      })
      expect(firstScreen).toEqual(Screens.ImportWallet)
    })
    it('should return PincodeSet if recoveringFromStoreWipe is false and onboardingNameScreenEnabled is false', () => {
      const firstScreen = firstOnboardingScreen({
        recoveringFromStoreWipe: false,
      })
      expect(firstScreen).toEqual(Screens.PincodeSet)
    })
    it('asks for the phrase first when the user chose to restore', () => {
      expect(
        firstOnboardingScreen({ recoveringFromStoreWipe: false, choseToRestoreAccount: true })
      ).toEqual(Screens.ImportWallet)
    })
  })

  it('restore flow: phrase, PIN, biometry, then the restoring step', () => {
    const onboardingProps = {
      ...mockOnboardingProps,
      choseToRestoreAccount: true,
      supportedBiometryType: BIOMETRY_TYPE.FACE_ID,
    }
    goToNextOnboardingScreen({ firstScreenInCurrentStep: Screens.PincodeSet, onboardingProps })
    expect(navigate).toHaveBeenLastCalledWith(Screens.EnableBiometry)
    goToNextOnboardingScreen({ firstScreenInCurrentStep: Screens.EnableBiometry, onboardingProps })
    expect(navigate).toHaveBeenLastCalledWith(Screens.ImportWalletProgress, { phase: 'restoring' })
    expect(popToScreen).not.toHaveBeenCalled()
  })

  describe('goToNextOnboardingScreen', () => {
    const onboardingProps = mockOnboardingProps
    beforeEach(() => {
      mockStore.dispatch.mockClear()
    })
    describe('Screens.EnableBiometry', () => {
      it('should go to the restoring step if choseToRestoreAccount is true', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.EnableBiometry,
          onboardingProps: {
            ...onboardingProps,
            choseToRestoreAccount: true,
          },
        })
        expect(navigate).toHaveBeenCalledWith(Screens.ImportWalletProgress, { phase: 'restoring' })
        expect(mockStore.dispatch).not.toHaveBeenCalledWith(initializeAccount())
      })
      it('should navigate to ImportWallet for the cloud backup restore', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.EnableBiometry,
          onboardingProps: {
            ...onboardingProps,
            choseToRestoreAccount: true,
            showCloudAccountBackupRestore: true,
          },
        })
        expect(navigate).not.toHaveBeenCalledWith(Screens.ImportWalletProgress, expect.anything())
      })
      it('should navigate to ProtectWallet screen if choseToRestoreAccount is false', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.EnableBiometry,
          onboardingProps: {
            ...onboardingProps,
            choseToRestoreAccount: false,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(initializeAccount())
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.ProtectWallet)
        )
        expect(navigate).toHaveBeenCalledWith(Screens.ProtectWallet)
      })
      it('should navigate to the CYA screen', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.EnableBiometry,
          onboardingProps: {
            ...onboardingProps,
            skipProtectWallet: true,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(initializeAccount())
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.ChooseYourAdventure)
        )
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateStatsigAndNavigate(Screens.ChooseYourAdventure)
        )
      })
    })

    describe('Screens.PincodeSet', () => {
      it('should navigate to EnableBiometry if supportedBiometryType is not null', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.PincodeSet,
          onboardingProps: {
            ...onboardingProps,
            supportedBiometryType: BIOMETRY_TYPE.FACE_ID,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.EnableBiometry)
        )
        expect(navigate).toHaveBeenCalledWith(Screens.EnableBiometry)
      })
      it('should go to the restoring step without biometry if choseToRestoreAccount is true', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.PincodeSet,
          onboardingProps: {
            ...onboardingProps,
            choseToRestoreAccount: true,
          },
        })
        expect(popToScreen).not.toHaveBeenCalled()
        expect(navigate).toHaveBeenCalledWith(Screens.ImportWalletProgress, { phase: 'restoring' })
      })
      it('should navigate to ImportWallet and popToScreen for the cloud backup restore', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.PincodeSet,
          onboardingProps: {
            ...onboardingProps,
            choseToRestoreAccount: true,
            showCloudAccountBackupRestore: true,
          },
        })
        expect(popToScreen).toHaveBeenCalledWith(Screens.Welcome)
      })
      it('should navigate to ProtectWallet', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.PincodeSet,
          onboardingProps,
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(initializeAccount())
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.ProtectWallet)
        )
        expect(navigate).toHaveBeenCalledWith(Screens.ProtectWallet)
      })
      it('should navigate to the CYA screen', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.PincodeSet,
          onboardingProps: {
            ...onboardingProps,
            skipProtectWallet: true,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(initializeAccount())
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateStatsigAndNavigate(Screens.ChooseYourAdventure)
        )
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.ChooseYourAdventure)
        )
      })
    })
    describe('Screens.ImportWallet', () => {
      it('should finish on WalletRestored if skipVerification is true', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ImportWallet,
          onboardingProps: {
            ...onboardingProps,
            skipVerification: true,
            recoveringFromStoreWipe: false,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(onboardingCompleted())
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateStatsigAndNavigate(Screens.WalletRestored, { origin: 'import' })
        )
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.WalletRestored)
        )
      })
      it('should finish on WalletRestored for a store wipe recovery', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ImportWallet,
          onboardingProps: {
            ...onboardingProps,
            recoveringFromStoreWipe: true,
            numberAlreadyVerifiedCentrally: true,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateStatsigAndNavigate(Screens.WalletRestored, { origin: 'storeWipe' })
        )
      })
      it('should otherwise navigate to VerificationStartScreen', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ImportWallet,
          onboardingProps: {
            ...onboardingProps,
          },
        })
        expect(navigate).toHaveBeenCalledWith(Screens.VerificationStartScreen)
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.VerificationStartScreen)
        )
      })
    })
    describe('Screens.ImportSelect', () => {
      it('should navigate to the CYA screen if skipVerification is true', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ImportSelect,
          onboardingProps: {
            ...onboardingProps,
            skipVerification: true,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateStatsigAndNavigate(Screens.ChooseYourAdventure)
        )
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.ChooseYourAdventure)
        )
      })
      it('should also navigate to the CYA screen if numberAlreadyVerifiedCentrally is true', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ImportSelect,
          onboardingProps: {
            ...onboardingProps,
            numberAlreadyVerifiedCentrally: true,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateStatsigAndNavigate(Screens.ChooseYourAdventure)
        )
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.ChooseYourAdventure)
        )
      })
      it('should otherwise navigate to LinkPhoneNumber', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ImportSelect,
          onboardingProps: {
            ...onboardingProps,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.LinkPhoneNumber)
        )
        expect(navigate).toHaveBeenCalledWith(Screens.LinkPhoneNumber)
      })
    })
    describe('Screens.VerificationStartScreen and Screens.LinkPhoneNumber', () => {
      it.each([Screens.VerificationStartScreen, Screens.LinkPhoneNumber])(
        'From %s should navigate to the Screens.ChooseYourAdventure',
        (screen) => {
          goToNextOnboardingScreen({
            firstScreenInCurrentStep: screen,
            onboardingProps: { ...onboardingProps },
          })
          expect(mockStore.dispatch).toHaveBeenCalledWith(
            updateStatsigAndNavigate(Screens.ChooseYourAdventure)
          )
          expect(mockStore.dispatch).toHaveBeenCalledWith(
            updateLastOnboardingScreen(Screens.ChooseYourAdventure)
          )
        }
      )
    })
    describe('Screens.ProtectWallet', () => {
      it('should navigate to the CYA screen if skipVerification is true', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ProtectWallet,
          onboardingProps: {
            ...onboardingProps,
            skipVerification: true,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateStatsigAndNavigate(Screens.ChooseYourAdventure)
        )
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.ChooseYourAdventure)
        )
      })
      it('should navigate to VerficationStartScreen if skipVerification is false and choseToRestoreAccount is false', () => {
        goToNextOnboardingScreen({
          firstScreenInCurrentStep: Screens.ProtectWallet,
          onboardingProps: {
            ...onboardingProps,
            choseToRestoreAccount: false,
          },
        })
        expect(mockStore.dispatch).toHaveBeenCalledWith(
          updateLastOnboardingScreen(Screens.VerificationStartScreen)
        )
        expect(navigate).toHaveBeenCalledWith(Screens.VerificationStartScreen)
      })
    })
  })
})
