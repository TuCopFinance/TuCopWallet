import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import WalletRestored from 'src/import/WalletRestored'
import { navigateHome } from 'src/navigator/NavigationService'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/home/useHomeTotalLocalBalance', () => ({
  useHomeTotalLocalBalance: jest.fn(() => null),
}))

describe('WalletRestored', () => {
  it('shows the restored address after an import and goes home', () => {
    const { getByTestId, getByText } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={WalletRestored} params={{ origin: 'import' }} />
      </Provider>
    )
    expect(getByText('walletRestored.title')).toBeTruthy()
    expect(getByText('walletRestored.importBody')).toBeTruthy()
    expect(getByTestId('WalletRestored/Address')).toBeTruthy()
    fireEvent.press(getByTestId('WalletRestored/GoHome'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('uses the recovery copy after a store wipe', () => {
    const { getByText, queryByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={WalletRestored} params={{ origin: 'storeWipe' }} />
      </Provider>
    )
    expect(getByText('walletRestored.storeWipeBody')).toBeTruthy()
    expect(queryByTestId('WalletRestored/Total')).toBeNull()
  })
})
