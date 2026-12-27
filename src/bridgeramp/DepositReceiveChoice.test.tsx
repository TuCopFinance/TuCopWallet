import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import DepositReceiveChoice from 'src/bridgeramp/DepositReceiveChoice'
import { DEPOSIT_PROBE_USDC, useDepositRoute } from 'src/bridgeramp/depositRoute'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/bridgeramp/depositRoute', () => ({
  ...jest.requireActual('src/bridgeramp/depositRoute'),
  useDepositRoute: jest.fn(),
}))
jest.mock('src/analytics/AppAnalytics')

const mockAvailability = jest.mocked(useDepositRoute)

function renderChoice() {
  const props = getMockStackScreenProps(Screens.DepositReceiveChoice)
  props.navigation.replace = jest.fn()
  const utils = render(
    <Provider store={createMockStore({})}>
      <DepositReceiveChoice {...props} />
    </Provider>
  )
  return { ...utils, navigation: props.navigation }
}

function dollarsGate(on: boolean) {
  jest
    .mocked(getFeatureGate)
    .mockImplementation((gate) => on && gate === StatsigFeatureGates.SHOW_USDCRAMP_ONRAMP)
}

describe('DepositReceiveChoice', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAvailability.mockReturnValue({ state: 'ready', quote: {} } as any)
  })

  it('preselects Pesos and opens the key screen for it', () => {
    dollarsGate(true)
    const { getByTestId, navigation } = renderChoice()

    expect(getByTestId('deposit-receive-pesos')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ selected: true })
    )
    fireEvent.press(getByTestId('deposit-receive-continue'))

    expect(navigation.navigate).toHaveBeenCalledWith(Screens.DepositKey, { receive: 'pesos' })
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      FiatExchangeEvents.ramp_deposit_receive_choice,
      { receive: 'pesos' }
    )
  })

  it('lets the user pick Dolares', () => {
    dollarsGate(true)
    const { getByTestId, navigation } = renderChoice()

    fireEvent.press(getByTestId('deposit-receive-dollars'))
    fireEvent.press(getByTestId('deposit-receive-continue'))

    expect(navigation.navigate).toHaveBeenCalledWith(Screens.DepositKey, { receive: 'dollars' })
  })

  it('counts the choice as step 1 of 3 under the service badge', () => {
    dollarsGate(true)
    const { getByTestId } = renderChoice()
    expect(getByTestId('ramp-step-badge')).toHaveTextContent('rampProviders.bridgeramp.name')
    expect(getByTestId('ramp-step-badge-step')).toHaveTextContent(
      'registrationSteps, {"step":1,"totalSteps":3}'
    )
  })

  it('skips the choice and opens the Pesos key when Pesos is the only option', () => {
    dollarsGate(false)
    const { queryByTestId, navigation } = renderChoice()
    expect(queryByTestId('deposit-receive-dollars')).toBeNull()
    expect(queryByTestId('deposit-receive-continue')).toBeNull()
    expect(navigation.replace).toHaveBeenCalledWith(Screens.DepositKey, {
      receive: 'pesos',
      skippedChoice: true,
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      FiatExchangeEvents.ramp_deposit_receive_choice,
      { receive: 'pesos' }
    )
  })

  it('waits for the price check before skipping the choice', () => {
    dollarsGate(false)
    mockAvailability.mockReturnValue({ state: 'loading' } as any)
    const { getByTestId, navigation } = renderChoice()
    expect(getByTestId('deposit-receive-checking')).toBeTruthy()
    expect(navigation.replace).not.toHaveBeenCalled()
  })

  it('closes Pesos when no route prices it, says Dolares can be received and preselects them', () => {
    dollarsGate(true)
    mockAvailability.mockReturnValue({ state: 'unavailable' } as any)
    const { getByTestId, getByText, navigation } = renderChoice()

    expect(getByTestId('deposit-receive-pesos')).toBeDisabled()
    expect(getByText('bridgeramp.v5.receive.closedNow')).toBeTruthy()
    // The pill already says Pesos are not available: the line only gives the way out.
    expect(getByText('pesosUnavailable.receiveDollars')).toBeTruthy()
    // At 320 the long pill must wrap under the label instead of reaching the radio.
    expect(getByTestId('deposit-receive-pesos-labelRow')).toHaveStyle({ flexWrap: 'wrap' })
    fireEvent.press(getByTestId('deposit-receive-continue'))
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.DepositKey, { receive: 'dollars' })
  })

  it('says only that Pesos are not available when Dolares is off', () => {
    dollarsGate(false)
    mockAvailability.mockReturnValue({ state: 'unavailable' } as any)
    const { getByTestId, queryByTestId } = renderChoice()

    expect(getByTestId('deposit-receive-closed')).toHaveTextContent('rampProviders.v5.none.title')
    expect(getByTestId('deposit-receive-closed')).not.toHaveTextContent('receiveDollars')
    expect(queryByTestId('deposit-receive-closed/Retry')).toBeNull()
    fireEvent.press(getByTestId('deposit-receive-closed/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('offers a retry when the test quote failed', () => {
    dollarsGate(false)
    mockAvailability.mockReturnValue({ state: 'error' } as any)
    const { getByTestId, queryByTestId } = renderChoice()

    expect(getByTestId('deposit-receive-closed')).toHaveTextContent(
      'bridgeramp.v5.receive.priceErrorTitle'
    )
    expect(queryByTestId('deposit-receive-closed/Done')).toBeNull()
    fireEvent.press(getByTestId('deposit-receive-closed/Retry'))
    expect(mockAvailability).toHaveBeenLastCalledWith(
      expect.any(String),
      DEPOSIT_PROBE_USDC,
      undefined,
      1
    )
  })
})
