import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import WalletConnectResult from 'src/walletConnect/screens/WalletConnectResult'
import { getMockStackScreenProps } from 'test/utils'

describe('WalletConnectResult', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows a sent payment', () => {
    const { getByText, getByTestId } = render(
      <WalletConnectResult
        {...getMockStackScreenProps(Screens.WalletConnectResult, {
          status: 'sent',
          dappName: 'Some Dapp',
          amountLabel: '2.50 Dolares',
        })}
      />
    )
    expect(getByText('dappRequest.sent.title, {"amount":"2.50 Dolares"}')).toBeTruthy()
    fireEvent.press(getByTestId('WalletConnectResult/SeeActivity'))
    expect(navigate).toHaveBeenCalledWith(Screens.TabActivity)
    fireEvent.press(getByTestId('WalletConnectResult/Done'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('shows a failed payment', () => {
    const { getByText, getByTestId } = render(
      <WalletConnectResult
        {...getMockStackScreenProps(Screens.WalletConnectResult, {
          status: 'failed',
          dappName: 'Some Dapp',
        })}
      />
    )
    expect(getByText('dappRequest.failed.body, {"dappName":"Some Dapp"}')).toBeTruthy()
    fireEvent.press(getByTestId('WalletConnectResult/Close'))
    expect(navigateBack).toHaveBeenCalled()
  })
})
