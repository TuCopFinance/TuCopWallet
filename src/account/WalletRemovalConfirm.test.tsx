import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { clearStoredAccount } from 'src/account/actions'
import WalletRemovalConfirm from 'src/account/WalletRemovalConfirm'
import { walletRemovalStatus } from 'src/account/walletRemovalStatus'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { restartApp } from 'src/utils/AppRestart'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockAccount } from 'test/values'

jest.mock('src/analytics/AppAnalytics')
jest.mock('src/utils/AppRestart')

function renderConfirm(account: string | null = mockAccount) {
  const store = createMockStore({ web3: { account } })
  const tree = render(
    <Provider store={store}>
      <WalletRemovalConfirm
        {...getMockStackScreenProps(Screens.WalletRemovalConfirm, { revokePhone: false })}
      />
    </Provider>
  )
  return { ...tree, store }
}

describe('WalletRemovalConfirm', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('enables the button only with the confirm word', () => {
    const { getByTestId, queryByTestId } = renderConfirm()
    expect(getByTestId('WalletRemovalConfirm/Remove')).toBeDisabled()

    fireEvent.changeText(getByTestId('WalletRemovalConfirm/Input'), 'borrr')
    expect(getByTestId('WalletRemovalConfirm/Wrong')).toBeTruthy()
    expect(getByTestId('WalletRemovalConfirm/Remove')).toBeDisabled()

    fireEvent.changeText(
      getByTestId('WalletRemovalConfirm/Input'),
      ' walletRemoval.confirm.word '.toLowerCase()
    )
    expect(queryByTestId('WalletRemovalConfirm/Wrong')).toBeNull()
    expect(getByTestId('WalletRemovalConfirm/Remove')).toBeEnabled()
  })

  it('removes the wallet and restarts the app from Listo', async () => {
    const { getByTestId, store } = renderConfirm()
    fireEvent.changeText(getByTestId('WalletRemovalConfirm/Input'), 'walletRemoval.confirm.word')
    fireEvent.press(getByTestId('WalletRemovalConfirm/Remove'))

    expect(store.getActions()).toContainEqual(clearStoredAccount(mockAccount.toLowerCase()))
    expect(getByTestId('WalletRemovalConfirm/Removing')).toBeTruthy()

    await act(async () => walletRemovalStatus.emit({ status: 'succeeded' }))
    expect(getByTestId('WalletRemovalConfirm/Done')).toBeTruthy()
    expect(restartApp).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('WalletRemovalConfirm/Restart'))
    expect(restartApp).toHaveBeenCalled()
  })

  it('shows the failure with the right text, retries and cancels', async () => {
    const { getByTestId, getByText, store } = renderConfirm()
    fireEvent.changeText(getByTestId('WalletRemovalConfirm/Input'), 'walletRemoval.confirm.word')
    fireEvent.press(getByTestId('WalletRemovalConfirm/Remove'))

    await act(async () =>
      walletRemovalStatus.emit({ status: 'failed', step: 'removeAccountLocally' })
    )
    expect(getByText('walletRemoval.failed.bodyPartial')).toBeTruthy()

    store.clearActions()
    fireEvent.press(getByTestId('WalletRemovalConfirm/Retry'))
    expect(store.getActions()).toContainEqual(clearStoredAccount(mockAccount.toLowerCase()))

    await act(async () =>
      walletRemovalStatus.emit({ status: 'failed', step: 'clearStoredAccounts' })
    )
    expect(getByText('walletRemoval.failed.bodyPartial')).toBeTruthy()
    fireEvent.press(getByTestId('WalletRemovalConfirm/CancelFailed'))
    expect(restartApp).toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('does not dispatch the removal without a wallet address', () => {
    const { getByTestId, getByText, store } = renderConfirm(null)
    fireEvent.changeText(getByTestId('WalletRemovalConfirm/Input'), 'walletRemoval.confirm.word')
    fireEvent.press(getByTestId('WalletRemovalConfirm/Remove'))

    expect(store.getActions()).not.toContainEqual(expect.objectContaining({ account: '' }))
    expect(getByTestId('WalletRemovalConfirm/Failed')).toBeTruthy()
    expect(getByText('walletRemoval.failed.body')).toBeTruthy()
    fireEvent.press(getByTestId('WalletRemovalConfirm/CancelFailed'))
    expect(navigate).toHaveBeenCalledWith(Screens.SecuritySubmenu)
    expect(restartApp).not.toHaveBeenCalled()
  })
})
