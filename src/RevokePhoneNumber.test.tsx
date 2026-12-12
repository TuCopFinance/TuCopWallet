import { render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import Toast from 'src/components/Toast'
import { RevokePhoneNumber } from 'src/RevokePhoneNumber'
import { useRevokeCurrentPhoneNumber } from 'src/verify/hooks'
import { isPhoneVerificationEnabled } from 'src/verify/phoneVerificationEnabled'
import { createMockStore } from 'test/utils'
import { mockE164Number } from 'test/values'

jest.mock('src/components/Toast', () => jest.fn(() => null))
jest.mock('src/verify/hooks', () => ({ useRevokeCurrentPhoneNumber: jest.fn() }))
jest.mock('src/verify/phoneVerificationEnabled', () => ({ isPhoneVerificationEnabled: jest.fn() }))

function renderAfterRevoke() {
  jest.mocked(useRevokeCurrentPhoneNumber).mockReturnValue({
    status: 'success',
    loading: false,
    execute: jest.fn(),
  } as any)
  const store = createMockStore({ account: { e164PhoneNumber: mockE164Number } })
  render(
    <Provider store={store}>
      <RevokePhoneNumber forwardedRef={{ current: null }} />
    </Provider>
  )
  const calls = jest.mocked(Toast).mock.calls
  return calls[calls.length - 1][0] as any
}

describe('RevokePhoneNumber', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('offers to add a new number after unlinking when verification is on', () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(true)
    const props = renderAfterRevoke()
    expect(props.showToast).toBe(true)
    expect(props.ctaLabel).toBe('revokePhoneNumber.addNewNumberButton')
    expect(props.onPressCta).toEqual(expect.any(Function))
  })

  it('shows the success toast without a link to verification when it is off', () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    const props = renderAfterRevoke()
    expect(props.showToast).toBe(true)
    expect(props.ctaLabel).toBeUndefined()
    expect(props.onPressCta).toBeUndefined()
  })
})
