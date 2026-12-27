import Clipboard from '@react-native-clipboard/clipboard'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import ErrorFooter from 'src/tucopramp/ErrorFooter'
import { forgetIdentityLimit, rememberIdentityLimit } from 'src/tucopramp/identityLimit'
import { createMockStore } from 'test/utils'

jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
}))

function renderFooter(props: React.ComponentProps<typeof ErrorFooter>) {
  return render(
    <Provider store={createMockStore({})}>
      <ErrorFooter {...props} />
    </Provider>
  )
}

describe('ErrorFooter', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('renders null when no props are populated', () => {
    const { toJSON } = renderFooter({ errorCode: 'invalid_body' })
    expect(toJSON()).toBeNull()
  })

  it.each([
    'rate_limited_ip',
    'rate_limited_consumer',
    'rate_limited_wallet',
    'rate_limited_api_key',
  ])('renders a countdown for %s', (errorCode) => {
    const { getByTestId } = renderFooter({ errorCode, retryAfterSeconds: 5, onRetry: jest.fn() })
    expect(getByTestId('tucopramp-error-retry-countdown')).toHaveTextContent(/5/)
  })

  it('renders a countdown for a rate_limited_* code + retryAfterSeconds and disables retry until 0', () => {
    const onRetry = jest.fn()
    const { getByTestId } = renderFooter({
      errorCode: 'rate_limited_ip',
      retryAfterSeconds: 3,
      onRetry,
    })
    expect(getByTestId('tucopramp-error-retry-countdown')).toHaveTextContent(/3/)

    // Advance 2 seconds via fake timers
    // Cast to void: act() returns a Thenable but the ops inside are synchronous
    // (jest.advanceTimersByTime is sync). No await needed.
    void act(() => {
      jest.advanceTimersByTime(2000)
    })
    expect(getByTestId('tucopramp-error-retry-countdown')).toHaveTextContent(/1/)

    // Still disabled while counting down
    const retryBtn = getByTestId('tucopramp-error-retry')
    fireEvent.press(retryBtn)
    expect(onRetry).not.toHaveBeenCalled()

    // Advance to 0 -> re-enabled
    // Cast to void: act() returns a Thenable but the ops inside are synchronous
    // (jest.advanceTimersByTime is sync). No await needed.
    void act(() => {
      jest.advanceTimersByTime(2000)
    })
    fireEvent.press(retryBtn)
    expect(onRetry).toHaveBeenCalled()
  })

  it('does NOT render a countdown when the code is not a rate_limited_* code', () => {
    const { queryByTestId } = renderFooter({
      errorCode: 'invalid_body',
      retryAfterSeconds: 30,
      onRetry: jest.fn(),
    })
    expect(queryByTestId('tucopramp-error-retry-countdown')).toBeNull()
  })

  it('renders request_id + copies to clipboard on press', () => {
    const { getByTestId } = renderFooter({
      errorCode: 'invalid_body',
      requestId: 'req_deadbeef',
    })
    expect(getByTestId('tucopramp-error-request-id')).toHaveTextContent('req_deadbeef')
    fireEvent.press(getByTestId('tucopramp-error-copy-request-id'))
    expect(Clipboard.setString).toHaveBeenCalledWith('req_deadbeef')
  })

  describe('identity_rate_limited', () => {
    beforeEach(() => forgetIdentityLimit())

    it('shows no time of its own and keeps retry disabled until Retry-After passes', () => {
      rememberIdentityLimit('identity_rate_limited', 90, 'p2p')
      const onRetry = jest.fn()
      const { getByTestId, queryByTestId } = renderFooter({
        errorCode: 'identity_rate_limited',
        retryAfterSeconds: 90,
        onRetry,
      })
      expect(queryByTestId('tucopramp-error-retry-countdown')).toBeNull()
      expect(getByTestId('tucopramp-error-retry')).toBeDisabled()
      void act(() => {
        jest.advanceTimersByTime(89_000)
      })
      expect(getByTestId('tucopramp-error-retry')).toBeDisabled()
      void act(() => {
        jest.advanceTimersByTime(1_000)
      })
      expect(getByTestId('tucopramp-error-retry')).toBeEnabled()
      fireEvent.press(getByTestId('tucopramp-error-retry'))
      expect(onRetry).toHaveBeenCalledTimes(1)
    })

    it('leaves retry enabled when the server sent no Retry-After', () => {
      rememberIdentityLimit('identity_rate_limited', undefined, 'p2p')
      const { getByTestId } = renderFooter({
        errorCode: 'identity_rate_limited',
        onRetry: jest.fn(),
      })
      expect(getByTestId('tucopramp-error-retry')).toBeEnabled()
    })
  })
})
