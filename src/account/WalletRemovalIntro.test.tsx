import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { FetchMock } from 'jest-fetch-mock/types'
import * as React from 'react'
import { Provider } from 'react-redux'
import WalletRemovalIntro from 'src/account/WalletRemovalIntro'
import { showError } from 'src/alert/actions'
import { ErrorMessages } from 'src/app/ErrorMessages'
import { ensurePincode, navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockE164Number } from 'test/values'

jest.mock('src/analytics/AppAnalytics')

const mockFetch = fetch as FetchMock

function renderIntro(revokePhone: boolean, storeOverrides: any = {}) {
  const store = createMockStore(storeOverrides)
  const tree = render(
    <Provider store={store}>
      <WalletRemovalIntro
        {...getMockStackScreenProps(Screens.WalletRemovalIntro, { revokePhone })}
      />
    </Provider>
  )
  return { ...tree, store }
}

describe('WalletRemovalIntro', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(ensurePincode).mockResolvedValue(true)
  })

  it('asks for the PIN and then shows the phrase to compare', async () => {
    const { getByTestId, getByText } = renderIntro(false)
    expect(getByText('walletRemoval.intro.title')).toBeTruthy()
    expect(getByTestId('StepProgress')).toBeTruthy()

    await act(async () => {
      fireEvent.press(getByTestId('WalletRemovalIntro/Yes'))
    })
    expect(ensurePincode).toHaveBeenCalledWith({
      title: 'securitySettings.confirmPinTitle',
      subtitle: 'walletRemoval.pinSubtitle',
    })
    expect(navigate).toHaveBeenCalledWith(Screens.BackupPhrase, {
      isAccountRemoval: true,
      revokePhone: false,
    })
  })

  it('does not continue when the PIN is cancelled', async () => {
    jest.mocked(ensurePincode).mockResolvedValue(false)
    const { getByTestId } = renderIntro(false)
    await act(async () => {
      fireEvent.press(getByTestId('WalletRemovalIntro/Yes'))
    })
    expect(navigate).not.toHaveBeenCalled()
  })

  it('save first opens the phrase after the PIN', async () => {
    const { getByTestId } = renderIntro(false)
    await act(async () => {
      fireEvent.press(getByTestId('WalletRemovalIntro/SaveFirst'))
    })
    expect(navigate).toHaveBeenCalledWith(Screens.BackupIntroduction, { origin: 'settings' })
  })

  it('stops when revoking the linked phone number fails', async () => {
    mockFetch.mockResponseOnce(JSON.stringify({ message: 'something went wrong' }), {
      status: 500,
    })
    const { getByTestId, store } = renderIntro(true, {
      app: { phoneNumberVerified: true },
      account: { e164PhoneNumber: mockE164Number },
    })
    store.clearActions()
    await act(async () => {
      fireEvent.press(getByTestId('WalletRemovalIntro/Yes'))
    })
    await waitFor(() =>
      expect(store.getActions()).toEqual([
        showError('revokePhoneNumber.revokeError' as ErrorMessages),
      ])
    )
    expect(ensurePincode).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })
})
