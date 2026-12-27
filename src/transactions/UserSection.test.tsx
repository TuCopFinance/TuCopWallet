import Clipboard from '@react-native-clipboard/clipboard'
import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { View } from 'react-native'
import { RecipientType } from 'src/recipients/recipient'
import UserSection from 'src/transactions/UserSection'
import { mockAccount } from 'test/values'

describe('UserSection', () => {
  it('shows the whole address on one line when the sender has no name, and copies it', () => {
    const { getByTestId, queryByTestId } = render(
      <UserSection
        type="received"
        recipient={{ address: mockAccount, recipientType: RecipientType.Address }}
        avatar={<View />}
        testID="TransferReceived"
      />
    )

    const text = getByTestId('AccountNumber')
    expect(text.props.numberOfLines).toBe(1)
    expect(text.props.selectable).toBe(false)
    expect(text).toHaveTextContent(mockAccount)
    expect(queryByTestId('TransferReceived/name')).toBeNull()
    fireEvent.press(getByTestId('CopyAddressToClipboard'))
    expect(Clipboard.setString).toHaveBeenCalledWith(mockAccount)
  })

  it('keeps the saved name and leaves the address inside the expandable box', () => {
    const { getByTestId, queryByTestId } = render(
      <UserSection
        type="received"
        recipient={{ name: 'Ana', address: mockAccount, recipientType: RecipientType.Address }}
        avatar={<View />}
        testID="TransferReceived"
      />
    )

    expect(getByTestId('TransferReceived/name')).toHaveTextContent('Ana')
    expect(queryByTestId('AccountNumber')).toBeNull()
  })
})
