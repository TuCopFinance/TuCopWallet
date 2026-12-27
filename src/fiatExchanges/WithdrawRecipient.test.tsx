import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import WithdrawRecipient from 'src/fiatExchanges/WithdrawRecipient'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { createMockStore } from 'test/utils'

describe('WithdrawRecipient', () => {
  beforeEach(() => jest.clearAllMocks())

  const renderScreen = () =>
    render(
      <Provider store={createMockStore()}>
        <WithdrawRecipient />
      </Provider>
    )

  it('asks who gets the money with one row each', () => {
    const { getByText, getByTestId } = renderScreen()
    expect(getByText('rampWithdraw.recipient.title')).toBeTruthy()
    expect(getByTestId('WithdrawRecipient/Me')).toHaveTextContent(
      'rampWithdraw.recipient.me.titlerampWithdraw.recipient.me.line'
    )
    expect(getByTestId('WithdrawRecipient/Other')).toHaveTextContent(
      'rampWithdraw.recipient.other.titlerampWithdraw.recipient.other.line'
    )
  })

  it('opens the Retirar chooser for the user', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('WithdrawRecipient/Me'))
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
  })

  it('opens Pagar for someone else', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('WithdrawRecipient/Other'))
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampPay)
  })
})
