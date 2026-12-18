import { fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import {
  recoveryPhraseInOnboardingCompleted,
  recoveryPhraseInOnboardingStarted,
} from 'src/account/actions'
import { RecoveryPhraseInOnboardingStatus } from 'src/account/reducer'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import ProtectWallet from 'src/onboarding/registration/ProtectWallet'
import { goToNextOnboardingScreen } from 'src/onboarding/steps'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockOnboardingProps } from 'test/values'

jest.mock('src/analytics/AppAnalytics')
jest.mock('src/pincode/authentication', () => ({
  getPassword: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({
  getWalletAsync: jest.fn().mockResolvedValue({
    unlockAccount: jest.fn(),
  }),
}))
jest.mock('src/onboarding/steps', () => ({
  getRegistrationStep: () => ({ step: 2, totalSteps: 4 }),
  goToNextOnboardingScreen: jest.fn(),
  onboardingPropsSelector: () => jest.requireActual('test/values').mockOnboardingProps,
}))
jest.mock('src/navigator/NavigationService', () => {
  const originalModule = jest.requireActual('src/navigator/NavigationService')
  return {
    ...originalModule,
    navigate: jest.fn(),
    ensurePincode: jest.fn().mockResolvedValue(true),
  }
})

const mockScreenProps = getMockStackScreenProps(Screens.ProtectWallet)

function renderScreen(
  status: RecoveryPhraseInOnboardingStatus = RecoveryPhraseInOnboardingStatus.NotStarted,
  account: string | null = '0xaccount'
) {
  const store = createMockStore({
    web3: { account },
    account: { recoveryPhraseInOnboardingStatus: status },
  })
  store.dispatch = jest.fn()
  const tree = render(
    <Provider store={store}>
      <ProtectWallet {...mockScreenProps} />
    </Provider>
  )
  return { store, ...tree }
}

describe('ProtectWallet', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the creating state while the wallet has no address', () => {
    const { getByTestId, queryByTestId } = renderScreen(
      RecoveryPhraseInOnboardingStatus.NotStarted,
      null
    )
    expect(getByTestId('ProtectWallet/Creating')).toBeTruthy()
    expect(queryByTestId('ProtectWallet/SeePhrase')).toBeNull()
  })

  it('shows the phrase intro with step progress and marks the step started', () => {
    const { store, getByTestId, getByText } = renderScreen()
    expect(store.dispatch).toHaveBeenCalledWith(recoveryPhraseInOnboardingStarted())
    expect(getByTestId('StepProgress')).toBeTruthy()
    expect(getByText('protectWallet.v5.title')).toBeTruthy()
    expect(getByTestId('ProtectWallet/Paper')).toBeTruthy()
    expect(getByTestId('ProtectWallet/Private')).toBeTruthy()
    expect(getByTestId('ProtectWallet/NeverAsk')).toBeTruthy()
  })

  it('shows the resume heading when the user comes back mid step', () => {
    const { store, getByText } = renderScreen(RecoveryPhraseInOnboardingStatus.InProgress)
    expect(store.dispatch).not.toHaveBeenCalled()
    expect(getByText('protectWallet.v5.resumeTitle')).toBeTruthy()
    expect(getByText('protectWallet.v5.resumeBody')).toBeTruthy()
  })

  it('asks for the PIN before showing the phrase', async () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('ProtectWallet/SeePhrase'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.protect_wallet_use_recovery)
    expect(ensurePincode).toHaveBeenCalled()
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(Screens.OnboardingRecoveryPhrase))
  })

  it('does not show the phrase when the PIN check fails', async () => {
    jest.mocked(ensurePincode).mockResolvedValueOnce(false)
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('ProtectWallet/SeePhrase'))
    await waitFor(() => expect(ensurePincode).toHaveBeenCalled())
    expect(navigate).not.toHaveBeenCalled()
  })

  it('skips to the end of onboarding with "later" and keeps the backup pending', () => {
    const { store, getByTestId } = renderScreen()
    fireEvent.press(getByTestId('ProtectWallet/Later'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.protect_wallet_later)
    expect(store.dispatch).toHaveBeenCalledWith(recoveryPhraseInOnboardingCompleted())
    expect(goToNextOnboardingScreen).toHaveBeenCalledWith({
      firstScreenInCurrentStep: Screens.ProtectWallet,
      onboardingProps: mockOnboardingProps,
    })
    expect(navigate).not.toHaveBeenCalled()
  })
})
