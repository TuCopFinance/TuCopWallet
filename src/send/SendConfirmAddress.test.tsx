import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SendEvents } from 'src/analytics/Events'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RecipientType } from 'src/recipients/recipient'
import SendConfirmAddress from 'src/send/SendConfirmAddress'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

const address = `0x${'ab'.repeat(20)}`
const known = `0xabab${'1'.repeat(32)}abab`

function renderScreen(params: any) {
  return render(
    <Provider store={createMockStore({})}>
      <SendConfirmAddress
        {...getMockStackScreenProps(Screens.SendConfirmAddress, {
          address,
          isFromScan: false,
          ...params,
        })}
      />
    </Provider>
  )
}

describe('SendConfirmAddress', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('continues with a new address after the check', () => {
    const { getByTestId } = renderScreen({})
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.check_account_alert_shown)
    fireEvent.press(getByTestId('SendConfirmAddress/Continue'))
    expect(navigate).toHaveBeenCalledWith(
      Screens.SendSelectToken,
      expect.objectContaining({
        recipient: { address, name: undefined, recipientType: RecipientType.Address },
      })
    )
  })

  it('goes back to the address step with it prefilled', () => {
    const { getByTestId } = renderScreen({})
    fireEvent.press(getByTestId('SendConfirmAddress/Change'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAddress, {
      prefillAddress: address,
      forceTokenId: undefined,
      defaultTokenIdOverride: undefined,
    })
  })

  it('offers the saved address when the new one only looks like it', () => {
    const { getByTestId, getByText } = renderScreen({
      lookalike: { address: known, name: 'Mama', source: 'saved' },
    })
    expect(getByText('sendFlow.lookalike.title')).toBeTruthy()
    fireEvent.press(getByTestId('SendConfirmAddress/UseSaved'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_lookalike_shown, {
      choice: 'saved',
    })
    expect(navigate).toHaveBeenCalledWith(
      Screens.SendSelectToken,
      expect.objectContaining({
        recipient: { address: known, name: 'Mama', recipientType: RecipientType.Address },
      })
    )
  })

  it('talks about an address already sent to when the lookalike is a recent', () => {
    const { getByTestId, getByText, queryByText } = renderScreen({
      lookalike: { address: known, name: null, source: 'recent' },
    })
    expect(getByText('sendFlow.lookalike.recentBody')).toBeTruthy()
    expect(getByText('sendFlow.lookalike.recentLabel')).toBeTruthy()
    expect(getByText('sendFlow.lookalike.recentHint')).toBeTruthy()
    expect(queryByText('sendFlow.lookalike.hint')).toBeNull()
    expect(getByTestId('SendConfirmAddress/Known')).toBeTruthy()
    fireEvent.press(getByTestId('SendConfirmAddress/UseSaved'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_lookalike_shown, {
      choice: 'recent',
    })
    expect(navigate).toHaveBeenCalledWith(
      Screens.SendSelectToken,
      expect.objectContaining({
        recipient: expect.objectContaining({ address: known }),
      })
    )
  })

  it('can still use the new address', () => {
    const { getByTestId } = renderScreen({
      lookalike: { address: known, name: null, source: 'recent' },
    })
    fireEvent.press(getByTestId('SendConfirmAddress/UseNew'))
    expect(navigate).toHaveBeenCalledWith(
      Screens.SendSelectToken,
      expect.objectContaining({ recipient: expect.objectContaining({ address }) })
    )
  })

  describe('code with an amount', () => {
    const confirmation = {
      transactionData: { recipient: { address } },
      isFromScan: true,
      origin: 'app_send_flow',
      amountFromCode: true,
    }

    it('opens the review after confirming the address', () => {
      const { getByTestId } = renderScreen({ confirmation })
      fireEvent.press(getByTestId('SendConfirmAddress/Continue'))
      expect(navigate).toHaveBeenCalledWith(Screens.SendConfirmation, confirmation)
    })

    it('opens the review only for the address the code named', () => {
      const { getByTestId } = renderScreen({
        confirmation,
        lookalike: { address: known, name: 'Mama', source: 'saved' },
      })
      fireEvent.press(getByTestId('SendConfirmAddress/UseSaved'))
      expect(navigate).not.toHaveBeenCalledWith(Screens.SendConfirmation, expect.anything())
      expect(navigate).toHaveBeenCalledWith(
        Screens.SendSelectToken,
        expect.objectContaining({ recipient: expect.objectContaining({ address: known }) })
      )
    })

    it('opens the review when the user keeps the code address over a lookalike', () => {
      const { getByTestId } = renderScreen({
        confirmation,
        lookalike: { address: known, name: 'Mama', source: 'saved' },
      })
      fireEvent.press(getByTestId('SendConfirmAddress/UseNew'))
      expect(navigate).toHaveBeenCalledWith(Screens.SendConfirmation, confirmation)
    })
  })
})
