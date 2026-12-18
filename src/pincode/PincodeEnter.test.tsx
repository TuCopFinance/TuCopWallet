import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { AuthenticationEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { checkPin } from 'src/pincode/authentication'
import PincodeEnter from 'src/pincode/PincodeEnter'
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

describe('PincodeEnter', () => {
  beforeEach(() => {
    jest.clearAllMocks()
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
})
