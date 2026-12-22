import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { AuthenticationEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import * as Keychain from 'react-native-keychain'
import { checkPin, PIN_ATTEMPTS_STORAGE_KEY } from 'src/pincode/authentication'
import PincodeEnter from 'src/pincode/PincodeEnter'
import { _resetPinAttemptsCacheForTests } from 'src/pincode/pinAttempts'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/analytics/AppAnalytics')

const mockedCheckPin = jest.mocked(checkPin)
const mockScreenProps = getMockStackScreenProps(Screens.PincodeEnter, {
  withVerification: true,
  onSuccess: jest.fn(),
  onCancel: jest.fn(),
})
const store = createMockStore()

const pin = '1234'

const renderComponentWithMockStore = () =>
  render(
    <Provider store={store}>
      <PincodeEnter {...mockScreenProps} />
    </Provider>
  )

async function enterPin(getByTestId: (id: string) => any, value = pin) {
  value.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
  await act(async () => {
    jest.runOnlyPendingTimers()
  })
}

describe('PincodeEnter', () => {
  beforeEach(async () => {
    jest.clearAllMocks()
    await Keychain.resetGenericPassword({ service: PIN_ATTEMPTS_STORAGE_KEY })
    _resetPinAttemptsCacheForTests()
  })

  it('renders the correct components', () => {
    const { getByTestId, getByText } = renderComponentWithMockStore()

    expect(getByText('confirmPin.title')).toBeTruthy()
    expect(getByTestId('PincodeDisplay')).toBeTruthy()
    Array.from(Array(10).keys()).forEach((number) => {
      expect(getByTestId(`digit${number}`)).toBeTruthy()
    })
  })

  it('calls onSuccess when PIN is correct', async () => {
    mockedCheckPin.mockResolvedValueOnce(true)
    const { getByTestId } = renderComponentWithMockStore()

    pin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))

    await act(() => {
      jest.runOnlyPendingTimers()
    })

    expect(mockScreenProps.route.params.onSuccess).toBeCalledWith(pin)
    expect(AppAnalytics.track).toHaveBeenCalledTimes(2)
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      AuthenticationEvents.get_pincode_with_input_start
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      AuthenticationEvents.get_pincode_with_input_complete
    )
  })

  it('shows wrong PIN notification', async () => {
    mockedCheckPin.mockResolvedValue(false)
    const { getByTestId, getByText } = renderComponentWithMockStore()

    pin.split('').forEach((number) => fireEvent.press(getByTestId(`digit${number}`)))
    await act(() => {
      jest.runOnlyPendingTimers()
    })

    expect(getByText('pincodeEnter.wrongV5')).toBeDefined()
    expect(getByText('pincodeEnter.wrongRetryV5')).toBeDefined()
    expect(store.getActions()).toEqual([])
    expect(AppAnalytics.track).toHaveBeenCalledTimes(2)
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      AuthenticationEvents.get_pincode_with_input_start
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      AuthenticationEvents.get_pincode_with_input_error
    )
  })

  it('shows the title and subtitle from the route', () => {
    const props = getMockStackScreenProps(Screens.PincodeEnter, {
      withVerification: true,
      onSuccess: jest.fn(),
      onCancel: jest.fn(),
      title: 'pincodeEnter.confirmTitleV5',
      subtitle: 'pincodeEnter.reason.restore',
    })
    const { getByText, queryByText } = render(
      <Provider store={store}>
        <PincodeEnter {...props} />
      </Provider>
    )

    expect(getByText('pincodeEnter.confirmTitleV5')).toBeTruthy()
    expect(getByText('pincodeEnter.reason.restore')).toBeTruthy()
    expect(queryByText('confirmPin.title')).toBeNull()
  })

  it('cancels when closed', () => {
    const onCancel = jest.fn()
    const props = getMockStackScreenProps(Screens.PincodeEnter, {
      withVerification: true,
      onSuccess: jest.fn(),
      onCancel,
    })
    const { getByTestId, unmount } = render(
      <Provider store={store}>
        <PincodeEnter {...props} />
      </Provider>
    )

    fireEvent.press(getByTestId('Pincode/Close'))
    expect(navigateBack).toHaveBeenCalledTimes(1)
    unmount()
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('warns when only two attempts are left', async () => {
    mockedCheckPin.mockResolvedValue(false)
    const { getByTestId, getByText } = renderComponentWithMockStore()

    for (let i = 0; i < 3; i++) {
      await enterPin(getByTestId)
    }

    expect(getByText('pincodeEnter.attemptsLeft, {"count":2}')).toBeTruthy()
  })

  it('locks the pad for a minute after five wrong PINs and ignores digits', async () => {
    mockedCheckPin.mockResolvedValue(false)
    const { getByTestId, queryByTestId } = renderComponentWithMockStore()

    for (let i = 0; i < 5; i++) {
      await enterPin(getByTestId)
    }

    expect(getByTestId('Pincode/Locked')).toHaveTextContent(
      'pinLock.wait, {"time":"pinLock.minutes, {\\"count\\":1}"}'
    )
    expect(queryByTestId('Pincode/Error')).toBeNull()

    await enterPin(getByTestId)
    expect(mockedCheckPin).toHaveBeenCalledTimes(5)
    expect(mockScreenProps.route.params.onSuccess).not.toHaveBeenCalled()
  })

  it('counts down in seconds in the last minute and unlocks when the wait ends', async () => {
    mockedCheckPin.mockResolvedValue(false)
    const { getByTestId, queryByTestId } = renderComponentWithMockStore()
    for (let i = 0; i < 5; i++) {
      await enterPin(getByTestId)
    }

    await act(async () => {
      jest.advanceTimersByTime(31 * 1000)
    })
    expect(getByTestId('Pincode/Locked')).toHaveTextContent(
      'pinLock.wait, {"time":"pinLock.seconds, {\\"count\\":29}"}'
    )

    await act(async () => {
      jest.advanceTimersByTime(30 * 1000)
    })
    expect(queryByTestId('Pincode/Locked')).toBeNull()

    mockedCheckPin.mockResolvedValue(true)
    await enterPin(getByTestId)
    expect(mockScreenProps.route.params.onSuccess).toHaveBeenCalledWith(pin)
  })

  it('does not apply the limit when the PIN is not verified here', async () => {
    const props = getMockStackScreenProps(Screens.PincodeEnter, {
      withVerification: false,
      onSuccess: jest.fn(),
      onCancel: jest.fn(),
    })
    const { getByTestId } = render(
      <Provider store={store}>
        <PincodeEnter {...props} />
      </Provider>
    )

    await enterPin(getByTestId)
    expect(mockedCheckPin).not.toHaveBeenCalled()
    expect(props.route.params.onSuccess).toHaveBeenCalledWith(pin)
  })
})
