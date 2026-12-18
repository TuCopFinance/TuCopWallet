import Clipboard from '@react-native-clipboard/clipboard'
import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import { recoveryPhraseInOnboardingCompleted } from 'src/account/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import OnboardingRecoveryPhrase from 'src/onboarding/registration/OnboardingRecoveryPhrase'
import { goToNextOnboardingScreen } from 'src/onboarding/steps'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockOnboardingProps, mockTwelveWordMnemonic } from 'test/values'

const mockUseAccountKey = jest.fn(() => mockTwelveWordMnemonic)

jest.mock('src/analytics/AppAnalytics')
jest.mock('src/backup/utils', () => ({
  useAccountKey: () => mockUseAccountKey(),
}))
jest.mock('src/onboarding/steps', () => ({
  goToNextOnboardingScreen: jest.fn(),
  getRegistrationStep: () => ({ step: 3, totalSteps: 4 }),
  onboardingPropsSelector: () => jest.requireActual('test/values').mockOnboardingProps,
}))

function renderScreen(params?: { origin?: 'cabOnboarding' }) {
  const store = createMockStore({ web3: { account: '0xaccount' } })
  store.dispatch = jest.fn()
  const tree = render(
    <Provider store={store}>
      <OnboardingRecoveryPhrase
        {...getMockStackScreenProps(Screens.OnboardingRecoveryPhrase, params)}
      />
    </Provider>
  )
  return { store, ...tree }
}

describe('OnboardingRecoveryPhrase', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the 12 words in a numbered grid with step progress', () => {
    const { getByTestId, getByText } = renderScreen()
    expect(getByTestId('StepProgress')).toBeTruthy()
    expect(getByText('recoveryPhrase.v5.title')).toBeTruthy()
    expect(getByTestId('AccountKeyWordsContainer')).toBeTruthy()
    const firstWord = mockTwelveWordMnemonic.split(' ')[0]
    expect(getByText(firstWord)).toBeTruthy()
    expect(getByText('12')).toBeTruthy()
  })

  it('goes to the quiz when the user wrote it down', () => {
    const { store, getByTestId } = renderScreen()
    fireEvent.press(getByTestId('protectWalletBottomSheetContinue'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.protect_wallet_complete)
    expect(navigate).toHaveBeenCalledWith(Screens.BackupQuiz, { origin: 'onboarding' })
    // Completed only after the quiz, skip or "later".
    expect(store.dispatch).not.toHaveBeenCalled()
    expect(goToNextOnboardingScreen).not.toHaveBeenCalled()
  })

  it('"later" finishes the step without the quiz', () => {
    const { store, getByTestId } = renderScreen()
    fireEvent.press(getByTestId('OnboardingRecoveryPhrase/Later'))
    expect(store.dispatch).toHaveBeenCalledWith(recoveryPhraseInOnboardingCompleted())
    expect(goToNextOnboardingScreen).toHaveBeenCalledWith({
      firstScreenInCurrentStep: Screens.ProtectWallet,
      onboardingProps: mockOnboardingProps,
    })
    expect(navigate).not.toHaveBeenCalled()
  })

  it('keeps the old continue for the cloud backup flow', () => {
    const { store, getByTestId, queryByTestId } = renderScreen({ origin: 'cabOnboarding' })
    expect(queryByTestId('StepProgress')).toBeNull()
    expect(queryByTestId('OnboardingRecoveryPhrase/Later')).toBeNull()
    fireEvent.press(getByTestId('protectWalletBottomSheetContinue'))
    expect(store.dispatch).toHaveBeenCalledWith(recoveryPhraseInOnboardingCompleted())
    expect(goToNextOnboardingScreen).toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('copies only after "copy anyway" in the warning sheet', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('protectWalletCopy'))
    expect(getByTestId('OnboardingRecoveryPhraseCopySheet')).toBeTruthy()

    fireEvent.press(getByTestId('OnboardingRecoveryPhraseCopySheet/WriteInstead'))
    expect(Clipboard.setString).not.toHaveBeenCalled()

    fireEvent.press(getByTestId('OnboardingRecoveryPhraseCopySheet/CopyAnyway'))
    expect(Clipboard.setString).toHaveBeenCalledWith(mockTwelveWordMnemonic)
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.protect_wallet_copy_phrase)
  })

  it('opens and dismisses the help sheet', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('helpButton'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.protect_wallet_help)
    expect(getByTestId('OnboardingRecoveryPhraseBottomSheet')).toBeTruthy()
    fireEvent.press(getByTestId('ProtectWalletBottomSheetContinue'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.protect_wallet_help_dismiss)
  })
})
