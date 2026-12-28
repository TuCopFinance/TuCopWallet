import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import ResendButtonWithDelay from 'src/verify/ResendButtonWithDelay'

describe('ResendButtonWithDelay', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 0 })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('keeps the phone texts and the 30 s wait by default', async () => {
    const onPress = jest.fn()
    const { getByTestId } = render(<ResendButtonWithDelay onPress={onPress} />)
    const button = getByTestId('PhoneVerificationResendSmsBtn')
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent(
      'phoneVerificationInput.resendButtonNotYetAvailable, {"secondsRemaining":30}'
    )
    await act(async () => {
      jest.advanceTimersByTime(31_000)
    })
    expect(button).toBeEnabled()
    expect(button).toHaveTextContent('phoneVerificationInput.resendButton')
    fireEvent.press(button)
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('takes its own wait, texts and id, and stays off when the caller says so', async () => {
    const props = {
      onPress: jest.fn(),
      delayMs: 60_000,
      label: 'Reenviar código',
      waitingLabel: (s: number) => `Reenviar en ${s} s`,
      testID: 'resend',
    }
    const { getByTestId, rerender } = render(<ResendButtonWithDelay {...props} />)
    expect(getByTestId('resend')).toHaveTextContent('Reenviar en 60 s')
    await act(async () => {
      jest.advanceTimersByTime(61_000)
    })
    expect(getByTestId('resend')).toHaveTextContent('Reenviar código')
    expect(getByTestId('resend')).toBeEnabled()
    rerender(<ResendButtonWithDelay {...props} disabled />)
    expect(getByTestId('resend')).toBeDisabled()
  })
})
