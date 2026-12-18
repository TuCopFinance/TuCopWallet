import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import { startStoreWipeRecovery } from 'src/account/actions'
import StoreWipeRecoveryScreen from 'src/account/StoreWipeRecoveryScreen'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { requestPincodeInput } from 'src/pincode/authentication'
import { consumePinPrompt } from 'src/pincode/pinPrompt'
import { createMockStore } from 'test/utils'

const mockAccount = '0x0000000000000000000000000000000000007E57'

jest.mock('src/config', () => ({
  ...jest.requireActual('src/config'),
  ONBOARDING_FEATURES_ENABLED: { CloudBackup: false },
}))

jest.mock('src/web3/contracts', () => ({
  ...(jest.requireActual('src/web3/contracts') as any),
  getKeychainAccounts: jest.fn().mockResolvedValue({
    getAccounts: jest.fn(() => [mockAccount]),
  }),
}))

describe('StoreWipRecoverScreen', () => {
  it('should render the correct elements and navigate to onboarding', async () => {
    const store = createMockStore({})

    const { getByText } = render(
      <Provider store={store}>
        <StoreWipeRecoveryScreen />
      </Provider>
    )

    let prompt: ReturnType<typeof consumePinPrompt> = null
    jest.mocked(requestPincodeInput).mockImplementationOnce(async () => {
      prompt = consumePinPrompt()
      return '123123'
    })

    expect(getByText('storeRecoveryV5.title')).toBeTruthy()
    expect(getByText('storeRecoveryV5.body')).toBeTruthy()

    await act(() => {
      fireEvent.press(getByText('storeRecoveryV5.cta'))
    })

    expect(prompt).toEqual({
      title: 'pincodeEnter.confirmTitleV5',
      subtitle: 'pincodeEnter.reason.restore',
    })
    expect(requestPincodeInput).toHaveBeenCalledWith(true, false, mockAccount)

    // The stored PIN was verified, so recovery goes straight to the phrase.
    expect(navigate).toHaveBeenCalledWith(Screens.ImportWallet)
    expect(navigate).not.toHaveBeenCalledWith(Screens.PincodeSet)
    expect(store.getActions()).toEqual([startStoreWipeRecovery(mockAccount)])
  })

  it('clears the PIN prompt when the PIN is cancelled', async () => {
    const store = createMockStore({})
    jest.mocked(requestPincodeInput).mockRejectedValueOnce('CANCELLED_PIN_INPUT')
    jest.mocked(navigate).mockClear()

    const { getByText } = render(
      <Provider store={store}>
        <StoreWipeRecoveryScreen />
      </Provider>
    )
    await act(() => {
      fireEvent.press(getByText('storeRecoveryV5.cta'))
    })

    expect(consumePinPrompt()).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
    expect(store.getActions()).toEqual([])
  })

  it('opens help', () => {
    const { getByText } = render(
      <Provider store={createMockStore({})}>
        <StoreWipeRecoveryScreen />
      </Provider>
    )
    fireEvent.press(getByText('help'))
    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
  })
})
