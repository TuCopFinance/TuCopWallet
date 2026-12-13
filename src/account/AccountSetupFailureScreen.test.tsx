import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import { initializeAccount } from 'src/account/actions'
import AccountSetupFailureScreen from 'src/account/AccountSetupFailureScreen'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore } from 'test/utils'

describe('AccountSetupFailureScreen', () => {
  const store = createMockStore({})
  const renderScreen = () =>
    render(
      <Provider store={store}>
        <AccountSetupFailureScreen />
      </Provider>
    )

  beforeEach(() => {
    jest.clearAllMocks()
    store.clearActions()
  })

  it('should render the correct elements', () => {
    const { getByText, queryByText } = renderScreen()

    expect(getByText('accountSetupFailedV5.title')).toBeTruthy()
    expect(getByText('accountSetupFailedV5.body')).toBeTruthy()
    expect(getByText('common.retry')).toBeTruthy()
    expect(getByText('help')).toBeTruthy()
    expect(queryByText('closeApp')).toBeNull()
  })

  it('retries creating the account and shows the creating screen again', () => {
    const { getByText } = renderScreen()

    fireEvent.press(getByText('common.retry'))

    expect(store.getActions()).toEqual([initializeAccount()])
    expect(navigateClearingStack).toHaveBeenCalledWith(Screens.ProtectWallet)
  })

  it('finishes the restore instead of opening the create flow for a restored wallet', () => {
    const restoreStore = createMockStore({ account: { choseToRestoreAccount: true } })
    const { getByText, getByTestId } = render(
      <Provider store={restoreStore}>
        <AccountSetupFailureScreen />
      </Provider>
    )

    fireEvent.press(getByText('common.retry'))

    expect(restoreStore.getActions()).toEqual([initializeAccount({ finishRestore: true })])
    expect(navigateClearingStack).not.toHaveBeenCalled()
    expect(getByTestId('AccountSetupFailure/Retry')).toBeDisabled()
  })

  it('should handle contact support', () => {
    const { getByText } = renderScreen()

    fireEvent.press(getByText('help'))

    expect(navigate).toHaveBeenCalledWith(Screens.SupportContact)
  })
})
