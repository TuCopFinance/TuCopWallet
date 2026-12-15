import Clipboard from '@react-native-clipboard/clipboard'
import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RecipientType } from 'src/recipients/recipient'
import SendEnterAddress from 'src/send/SendEnterAddress'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockAccount, mockAccount2 } from 'test/values'

jest.mock('@react-native-clipboard/clipboard')
jest.mock('src/utils/IosVersionUtils')

const saved = mockAccount2.toLowerCase()
const newAddress = `0x${'ab'.repeat(20)}`
const lookalike = `${saved.slice(0, 6)}${'0'.repeat(32)}${saved.slice(-4)}`

function renderScreen(params?: any) {
  return render(
    <Provider
      store={createMockStore({
        send: {
          recentRecipients: [],
          savedRecipients: [{ address: saved, name: 'Mama', savedAt: 1 }],
        },
      })}
    >
      <SendEnterAddress {...getMockStackScreenProps(Screens.SendEnterAddress, params)} />
    </Provider>
  )
}

describe('SendEnterAddress', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(Clipboard.getString).mockResolvedValue('')
    jest.mocked(Clipboard.hasString).mockResolvedValue(false)
  })

  it('shows how many characters are missing after leaving the field', () => {
    const { getByTestId, queryByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('SendEnterAddress/Input'), newAddress.slice(0, 40))
    expect(queryByTestId('SendEnterAddress/Error')).toBeNull()
    fireEvent(getByTestId('SendEnterAddress/Input'), 'blur')
    expect(getByTestId('SendEnterAddress/Error')).toHaveTextContent(
      'sendFlow.address.errors.missingChars, {"count":2}'
    )
    expect(getByTestId('SendEnterAddress/Continue')).toBeDisabled()
  })

  it('rejects the own address', () => {
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('SendEnterAddress/Input'), mockAccount)
    expect(getByTestId('SendEnterAddress/Error')).toHaveTextContent(
      'sendFlow.address.errors.ownAddress'
    )
  })

  it('asks to confirm a new address', () => {
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('SendEnterAddress/Input'), newAddress)
    fireEvent.press(getByTestId('SendEnterAddress/Continue'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendConfirmAddress, {
      address: newAddress,
      lookalike: undefined,
      isFromScan: false,
      forceTokenId: undefined,
      defaultTokenIdOverride: undefined,
    })
  })

  it('skips the confirmation for a saved address', () => {
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('SendEnterAddress/Input'), mockAccount2)
    fireEvent.press(getByTestId('SendEnterAddress/Continue'))
    expect(navigate).toHaveBeenCalledWith(
      Screens.SendSelectToken,
      expect.objectContaining({
        recipient: { address: saved, name: 'Mama', recipientType: RecipientType.Address },
      })
    )
  })

  it('warns about an address that looks like a saved one', () => {
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('SendEnterAddress/Input'), lookalike)
    fireEvent.press(getByTestId('SendEnterAddress/Continue'))
    expect(navigate).toHaveBeenCalledWith(
      Screens.SendConfirmAddress,
      expect.objectContaining({
        address: lookalike,
        lookalike: { address: saved, name: 'Mama', source: 'saved' },
      })
    )
  })

  it('clears the field with Borrar and keeps a prefilled address', () => {
    const { getByTestId } = renderScreen({ prefillAddress: newAddress })
    expect(getByTestId('SendEnterAddress/Input').props.value).toBe(newAddress)
    fireEvent.press(getByTestId('SendEnterAddress/Clear'))
    expect(getByTestId('SendEnterAddress/Input').props.value).toBe('')
  })
})
