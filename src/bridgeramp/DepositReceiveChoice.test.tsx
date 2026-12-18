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

  it('hides Dolares while its gate is off', () => {
    dollarsGate(false)
    const { queryByTestId } = renderChoice()
    expect(queryByTestId('deposit-receive-dollars')).toBeNull()
  })

  it('closes Pesos outside banking hours and preselects Dolares', () => {
    dollarsGate(true)
    mockAvailability.mockReturnValue({ state: 'unavailable' } as any)
    const { getByTestId, getByText, navigation } = renderChoice()

    expect(getByTestId('deposit-receive-pesos')).toBeDisabled()
    expect(getByText('bridgeramp.v5.receive.closedNow')).toBeTruthy()
    expect(getByText('bridgeramp.v5.receive.pesosClosed')).toBeTruthy()
    fireEvent.press(getByTestId('deposit-receive-continue'))
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.DepositKey, { receive: 'dollars' })
  })

  it('says top-ups are not possible now when Pesos is closed and Dolares is off', () => {
    dollarsGate(false)
    mockAvailability.mockReturnValue({ state: 'error' } as any)
    const { getByTestId } = renderChoice()

    expect(getByTestId('deposit-receive-closed')).toBeTruthy()
    fireEvent.press(getByTestId('deposit-receive-closed/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })
})
