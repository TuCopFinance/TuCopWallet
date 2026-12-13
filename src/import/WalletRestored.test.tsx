import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import WalletRestored from 'src/import/WalletRestored'
import { phraseCorrectionNotice } from 'src/import/phraseCorrectionNotice'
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
    expect(queryByTestId('WalletRestored/PhraseCorrected')).toBeNull()
  })

  it('says once that the phrase was autocorrected, with the settings path', () => {
    phraseCorrectionNotice.set(1)
    const renderScreen = () =>
      render(
        <Provider store={createMockStore()}>
          <MockedNavigator component={WalletRestored} params={{ origin: 'import' }} />
        </Provider>
      )
    const first = renderScreen()
    expect(first.getByTestId('WalletRestored/PhraseCorrected')).toHaveTextContent(
      'walletRestored.phraseCorrectedOne, {"count":1,"settings":"settings","security":"securityPrivacy","recovery":"accountKey"}'
    )
    first.unmount()
    expect(renderScreen().queryByTestId('WalletRestored/PhraseCorrected')).toBeNull()
  })

  it('names how many words were corrected when there were several', () => {
    phraseCorrectionNotice.set(2)
    const { getByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={WalletRestored} params={{ origin: 'import' }} />
      </Provider>
    )
    expect(getByTestId('WalletRestored/PhraseCorrected')).toHaveTextContent(
      /walletRestored.phraseCorrectedMany, \{"count":2/
    )
  })
})
