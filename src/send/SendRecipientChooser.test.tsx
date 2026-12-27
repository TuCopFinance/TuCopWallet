import Clipboard from '@react-native-clipboard/clipboard'
import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { SendOrigin } from 'src/analytics/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RecipientType } from 'src/recipients/recipient'
import SendSelectRecipient from 'src/send/SendSelectRecipient'
import { Actions } from 'src/send/actions'
import { getFeatureGate } from 'src/statsig'
import { isPhoneVerificationEnabled } from 'src/verify/phoneVerificationEnabled'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockAccount2, mockAccount3, mockCusdTokenId } from 'test/values'

jest.mock('@react-native-clipboard/clipboard')
jest.mock('src/utils/IosVersionUtils')
jest.mock('src/statsig')
jest.mock('src/verify/phoneVerificationEnabled', () => ({
  isPhoneVerificationEnabled: jest.fn(),
  PHONE_VERIFICATION_SCREENS: [],
}))

const saved = mockAccount2.toLowerCase()
const recent = mockAccount3.toLowerCase()

function renderChooser(storeOverrides: any = {}) {
  const store = createMockStore({
    send: {
      recentRecipients: [
        { address: recent, recipientType: RecipientType.Address },
        { address: saved, recipientType: RecipientType.Address },
      ],
      savedRecipients: [{ address: saved, name: 'Mama', savedAt: 1 }],
      lastSentByAddress: {
        [recent]: { tokenId: mockCusdTokenId, amount: '10', timestamp: 1 },
      },
    },
    ...storeOverrides,
  })
  const tree = render(
    <Provider store={store}>
      <SendSelectRecipient {...getMockStackScreenProps(Screens.SendSelectRecipient)} />
    </Provider>
  )
  return { store, ...tree }
}

describe('SendRecipientChooser (phone sends off)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(Clipboard.getString).mockResolvedValue('')
    jest.mocked(Clipboard.hasString).mockResolvedValue(false)
  })

  it('shows the three ways to send and no phone search', () => {
    const { getByTestId, queryByTestId, getByText } = renderChooser()
    expect(getByTestId('SendRecipientChooser/Paste')).toBeTruthy()
    expect(getByTestId('SendRecipientChooser/Scan')).toBeTruthy()
    expect(getByTestId('SendRecipientChooser/Pay')).toBeTruthy()
    expect(getByTestId('StepProgress')).toBeTruthy()
    expect(getByText('sendFlow.recipient.title')).toBeTruthy()
    expect(queryByTestId('SendSelectRecipientSearchInput')).toBeNull()
  })

  it('points bank payments to Retirar', () => {
    const { getByTestId } = renderChooser()
    expect(getByTestId('SendRecipientChooser/BankHint')).toBeTruthy()
    expect(getByTestId('SendRecipientChooser/BankHint/Withdraw')).toBeTruthy()
  })

  it('hides the pay row when the pay gate is off', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { queryByTestId } = renderChooser()
    expect(queryByTestId('SendRecipientChooser/Pay')).toBeNull()
  })

  it('lists saved names and recents without repeating a saved address', () => {
    const { getByTestId, queryByTestId } = renderChooser()
    expect(getByTestId(`SendRecipientChooser/Saved/${saved}`)).toBeTruthy()
    expect(getByTestId(`SendRecipientChooser/Recent/${recent}`)).toBeTruthy()
    expect(queryByTestId(`SendRecipientChooser/Recent/${saved}`)).toBeNull()
    expect(getByTestId(`SendRecipientChooser/Recent/${recent}/Detail`)).toBeTruthy()
  })

  it('shows one recent row when the same address is stored in two letter cases', () => {
    const { getAllByTestId } = renderChooser({
      send: {
        recentRecipients: [
          { address: mockAccount3, recipientType: RecipientType.Address },
          { address: recent, recipientType: RecipientType.Address },
        ],
        savedRecipients: [],
        lastSentByAddress: {},
      },
    })
    expect(getAllByTestId(`SendRecipientChooser/Recent/${recent}`)).toHaveLength(1)
  })

  it('goes on to the amount with the saved name', () => {
    const { getByTestId } = renderChooser()
    fireEvent.press(getByTestId(`SendRecipientChooser/Saved/${saved}`))
    expect(navigate).toHaveBeenCalledWith(Screens.SendSelectToken, {
      isFromScan: false,
      forceTokenId: undefined,
      defaultTokenIdOverride: undefined,
      origin: SendOrigin.AppSendFlow,
      recipient: { address: saved, name: 'Mama', recipientType: RecipientType.Address },
    })
  })

  it('opens the address step from the paste row', () => {
    const { getByTestId } = renderChooser()
    fireEvent.press(getByTestId('SendRecipientChooser/Paste'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAddress, {
      forceTokenId: undefined,
      defaultTokenIdOverride: undefined,
    })
  })

  it('removes a saved name from the long press options', () => {
    const { getByTestId, store } = renderChooser()
    fireEvent(getByTestId(`SendRecipientChooser/Saved/${saved}`), 'onLongPress')
    fireEvent.press(getByTestId('SavedRecipientOptionsSheet/Remove'))
    expect(store.getActions()).toContainEqual({
      type: Actions.RECIPIENT_REMOVED,
      address: saved,
    })
  })

  it('renames a saved name', () => {
    const { getByTestId, store } = renderChooser()
    fireEvent(getByTestId(`SendRecipientChooser/Saved/${saved}`), 'onLongPress')
    fireEvent.press(getByTestId('SavedRecipientOptionsSheet/Rename'))
    fireEvent.changeText(getByTestId('SaveRecipientNameSheet/Input'), 'Mamita')
    fireEvent.press(getByTestId('SaveRecipientNameSheet/Save'))
    expect(store.getActions()).toContainEqual({
      type: Actions.RECIPIENT_SAVED,
      address: saved,
      name: 'Mamita',
    })
  })

  it('shows the empty state with no balance and routes to Recargar / Recibir', () => {
    const { getByTestId, queryByTestId } = renderChooser({
      tokens: {
        tokenBalances: {
          [mockCusdTokenId]: {
            tokenId: mockCusdTokenId,
            networkId: 'celo-mainnet',
            address: '0x765de816845861e75a25fca122bb6898b8b1282a',
            symbol: 'USDm',
            decimals: 18,
            balance: '0',
            priceUsd: '1',
            isFeeCurrency: true,
            name: 'Mento Dollar',
          },
        },
      },
    })
    expect(getByTestId('SendRecipientChooser/Empty')).toBeTruthy()
    expect(queryByTestId('SendRecipientChooser/Paste')).toBeNull()
    fireEvent.press(getByTestId('SendRecipientChooser/Receive'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
  })
})
