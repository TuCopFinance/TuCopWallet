import { render } from '@testing-library/react-native'
import * as React from 'react'
import { SendSelectRecipientSearchInput } from 'src/send/SendSelectRecipientSearchInput'
import { isPhoneVerificationEnabled } from 'src/verify/phoneVerificationEnabled'

jest.mock('src/verify/phoneVerificationEnabled', () => ({
  isPhoneVerificationEnabled: jest.fn(),
}))

describe('SendSelectRecipientSearchInput', () => {
  it('asks for an address only when phone verification is off', () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    const { getByTestId } = render(
      <SendSelectRecipientSearchInput input="" onChangeText={jest.fn()} />
    )
    expect(getByTestId('SendSelectRecipientSearchInput').props.placeholder).toBe(
      'sendSelectRecipient.searchInputPlaceholderAddressOnly'
    )
  })

  it('keeps the address or phone placeholder when phone verification is on', () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(true)
    const { getByTestId } = render(
      <SendSelectRecipientSearchInput input="" onChangeText={jest.fn()} />
    )
    expect(getByTestId('SendSelectRecipientSearchInput').props.placeholder).toBe(
      'sendSelectRecipient.searchInputPlaceholder'
    )
  })
})
