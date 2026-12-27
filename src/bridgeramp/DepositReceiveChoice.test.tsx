import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import DepositReceiveChoice from 'src/bridgeramp/DepositReceiveChoice'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import { navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/bridgeramp/useBridgeRampAvailability')
jest.mock('src/analytics/AppAnalytics')

const mockAvailability = jest.mocked(useBridgeRampAvailability)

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
    mockAvailability.mockReturnValue({ state: 'available' } as any)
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
    mockAvailability.mockReturnValue({ state: 'checking' } as any)
    const { getByTestId, navigation } = renderChoice()
    expect(getByTestId('deposit-receive-checking')).toBeTruthy()
    expect(navigation.replace).not.toHaveBeenCalled()
  })

  it('closes Pesos outside banking hours and preselects Dolares', () => {
    dollarsGate(true)
    mockAvailability.mockReturnValue({ state: 'unavailable' } as any)
    const { getByTestId, getByText, navigation } = renderChoice()

    expect(getByTestId('deposit-receive-pesos')).toBeDisabled()
    expect(getByText('bridgeramp.v5.receive.closedNow')).toBeTruthy()
    expect(getByText('bridgeramp.v5.receive.pesosClosed')).toBeTruthy()
    // At 320 the long pill must wrap under the label instead of reaching the radio.
    expect(getByTestId('deposit-receive-pesos-labelRow')).toHaveStyle({ flexWrap: 'wrap' })
    fireEvent.press(getByTestId('deposit-receive-continue'))
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.DepositKey, { receive: 'dollars' })
  })

  it('says top-ups are not possible outside banking hours when Dolares is off', () => {
    dollarsGate(false)
    mockAvailability.mockReturnValue({ state: 'unavailable' } as any)
    const { getByTestId, queryByTestId } = renderChoice()

    expect(getByTestId('deposit-receive-closed')).toHaveTextContent('rampProviders.v5.none.title')
    expect(queryByTestId('deposit-receive-closed/Retry')).toBeNull()
    fireEvent.press(getByTestId('deposit-receive-closed/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('offers a retry when the price could not be read, apart from banking hours', () => {
    dollarsGate(false)
    mockAvailability.mockReturnValue({ state: 'error' } as any)
    const { getByTestId, queryByTestId } = renderChoice()

    expect(getByTestId('deposit-receive-closed')).toHaveTextContent(
      'bridgeramp.v5.receive.priceErrorTitle'
    )
    expect(queryByTestId('deposit-receive-closed/Done')).toBeNull()
    fireEvent.press(getByTestId('deposit-receive-closed/Retry'))
    expect(mockAvailability).toHaveBeenLastCalledWith(true, 1)
  })
})
