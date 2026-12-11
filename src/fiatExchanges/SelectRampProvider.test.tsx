import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { getCopmOracleStatus } from 'src/bridgeramp/mentoOracle'
import SelectRampProvider from 'src/fiatExchanges/SelectRampProvider'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { checkActiveOfframpOrder } from 'src/tucopramp/saga'
import { RecursivePartial, createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/bridgeramp/mentoOracle')

const mockOracle = jest.mocked(getCopmOracleStatus)

const freshOracle = {
  fresh: true,
  lastReportAt: 1_791_579_364,
  ageSeconds: 60,
  expirySeconds: 360,
  copPerUsd: 3195,
}

const ALL_GATES = [
  StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
  StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP,
  StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
  StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP,
  StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
]

function enableGates(gates: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
}

function renderScreen(
  direction: 'offramp' | 'onramp',
  storeOverrides: RecursivePartial<RootState> = {}
) {
  const store = createMockStore(storeOverrides)
  const result = render(
    <Provider store={store}>
      <SelectRampProvider {...getMockStackScreenProps(Screens.SelectRampProvider, { direction })} />
    </Provider>
  )
  return { ...result, store }
}

describe('SelectRampProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockOracle.mockResolvedValue(freshOracle)
  })

  it('shows the same two ramps with one title on both entries', async () => {
    enableGates(ALL_GATES)

    for (const direction of ['offramp', 'onramp'] as const) {
      const { getByText, getByTestId, queryByTestId, unmount } = renderScreen(direction)
      await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())

      expect(getByText('rampProviders.title')).toBeTruthy()
      expect(getByTestId('ramp-provider-bridgeramp-buy')).toBeTruthy()
      expect(getByTestId('ramp-provider-bridgeramp-sell')).toBeTruthy()
      expect(getByTestId('ramp-provider-bridgeramp-pay')).toBeTruthy()
      expect(getByTestId('ramp-provider-tucopramp-buy')).toBeTruthy()
      expect(getByTestId('ramp-provider-tucopramp-sell')).toBeTruthy()
      expect(queryByTestId('ramp-provider-tucopramp-pay')).toBeNull()
      unmount()
    }
  }, 20000)

  it('never names the payment providers on the cards', () => {
    enableGates(ALL_GATES)

    const { queryByTestId } = renderScreen('offramp')

    expect(queryByTestId('ramp-provider-tucopramp-by')).toBeNull()
    expect(queryByTestId('ramp-provider-bridgeramp-by')).toBeNull()
  })

  it('opens each P2P flow from its button', () => {
    enableGates([
      StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
      StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP,
    ])

    const { getByTestId } = renderScreen('offramp')

    fireEvent.press(getByTestId('ramp-provider-tucopramp-sell'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow)
    fireEvent.press(getByTestId('ramp-provider-tucopramp-buy'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOnrampFlow)
  })

  it('lists TuCOP Ramp as coming soon when its gates are off and skips the oracle', () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP])

    const { getByTestId, queryByTestId } = renderScreen('offramp')

    expect(getByTestId('ramp-provider-bridgeramp-coming-soon')).toHaveTextContent(
      'rampProviders.comingSoon'
    )
    expect(queryByTestId('ramp-provider-bridgeramp-buy')).toBeNull()
    expect(queryByTestId('ramp-provider-bridgeramp-sell')).toBeNull()
    expect(mockOracle).not.toHaveBeenCalled()
  })

  it('only shows the actions whose gate is on', () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])

    const { getByTestId, queryByTestId } = renderScreen('offramp')

    expect(getByTestId('ramp-provider-tucopramp-buy')).toBeTruthy()
    expect(queryByTestId('ramp-provider-tucopramp-sell')).toBeNull()
  })

  it('opens TuCOP Ramp in the chosen direction when the oracle is fresh', async () => {
    enableGates(ALL_GATES)

    const { getByTestId, queryByTestId } = renderScreen('onramp')

    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())
    expect(queryByTestId('ramp-provider-bridgeramp-blocked')).toBeNull()

    fireEvent.press(getByTestId('ramp-provider-bridgeramp-sell'))
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'offramp' })
    fireEvent.press(getByTestId('ramp-provider-bridgeramp-buy'))
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'onramp' })
  })

  it('opens paying to a key from the TuCOP Ramp card', async () => {
    enableGates(ALL_GATES)

    const { getByTestId, queryByTestId } = renderScreen('onramp')

    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())
    expect(getByTestId('ramp-provider-bridgeramp-pay')).toHaveTextContent(
      'rampProviders.actions.pay'
    )
    fireEvent.press(getByTestId('ramp-provider-bridgeramp-pay'))
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampPay)
  })

  it('hides pay while the dollar withdraw gate is off', () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP])

    const { queryByTestId } = renderScreen('offramp')

    expect(queryByTestId('ramp-provider-bridgeramp-pay')).toBeNull()
  })

  it('blocks TuCOP Ramp when the COPm oracle is stale and keeps P2P usable', async () => {
    enableGates([
      StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
      StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
    ])
    mockOracle.mockResolvedValue({ ...freshOracle, fresh: false, ageSeconds: 22_816 })

    const { getByTestId } = renderScreen('offramp')

    await waitFor(() =>
      expect(getByTestId('ramp-provider-bridgeramp-blocked')).toHaveTextContent(
        'rampProviders.bridgeramp.outsideHours'
      )
    )
    await act(async () => {
      fireEvent.press(getByTestId('ramp-provider-bridgeramp-sell'))
    })
    expect(navigate).not.toHaveBeenCalledWith(Screens.BridgeRampFlow, expect.anything())

    fireEvent.press(getByTestId('ramp-provider-tucopramp-sell'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow)
  })

  it('blocks TuCOP Ramp when the oracle cannot be read', async () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP])
    mockOracle.mockRejectedValue(new Error('rpc down'))

    const { getByTestId } = renderScreen('onramp')

    await waitFor(() =>
      expect(getByTestId('ramp-provider-bridgeramp-blocked')).toHaveTextContent(
        'rampProviders.bridgeramp.unreachableNoAlternative'
      )
    )
  })

  it('tells the user when no ramp is enabled', () => {
    enableGates([])

    const { getByTestId, queryByTestId } = renderScreen('offramp')

    expect(getByTestId('ramp-provider-none')).toBeTruthy()
    expect(queryByTestId('ramp-orders')).toBeNull()
  })

  it('uses the no-alternative copy when P2P is hidden', async () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP])
    mockOracle.mockResolvedValue({ ...freshOracle, fresh: false, ageSeconds: 22_816 })

    const { getByTestId } = renderScreen('offramp')

    await waitFor(() =>
      expect(getByTestId('ramp-provider-bridgeramp-blocked')).toHaveTextContent(
        'rampProviders.bridgeramp.outsideHoursNoAlternative'
      )
    )
  })

  it('retries the availability check right away after an error', async () => {
    enableGates([
      StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP,
      StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP,
    ])
    mockOracle.mockRejectedValueOnce(new Error('rpc down'))

    const { getByTestId, queryByTestId } = renderScreen('onramp')

    await waitFor(() => expect(getByTestId('ramp-provider-bridgeramp-retry')).toBeTruthy())
    expect(mockOracle).toHaveBeenCalledTimes(1)

    await act(async () => {
      fireEvent.press(getByTestId('ramp-provider-bridgeramp-retry'))
    })

    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-blocked')).toBeNull())
    expect(mockOracle).toHaveBeenCalledTimes(2)
    expect(navigate).not.toHaveBeenCalled()

    fireEvent.press(getByTestId('ramp-provider-bridgeramp-buy'))
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'onramp' })
  })

  it('tracks the chooser opening and the chosen ramp', async () => {
    enableGates(ALL_GATES)

    const { getByTestId, queryByTestId } = renderScreen('offramp')

    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_open, {
      direction: 'offramp',
    })

    fireEvent.press(getByTestId('ramp-provider-tucopramp-buy'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_p2p',
      direction: 'onramp',
    })

    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())
    fireEvent.press(getByTestId('ramp-provider-bridgeramp-sell'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_bridge',
      direction: 'offramp',
    })
  })

  it('checks for an active P2P sale on mount', () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP])

    const { store, queryByTestId } = renderScreen('offramp')

    expect(store.getActions()).toContainEqual(checkActiveOfframpOrder())
    expect(queryByTestId('ramp-resume-offramp')).toBeNull()
  })

  it('offers to resume an active P2P sale even when its gate is off', () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP])

    const { getByTestId } = renderScreen('offramp', {
      tucopramp: { offramp: { activeCheckStatus: 'done', activeOrderId: 'order-1' } },
    })

    expect(getByTestId('ramp-provider-tucopramp-coming-soon')).toBeTruthy()
    expect(getByTestId('ramp-resume-offramp')).toBeTruthy()

    fireEvent.press(getByTestId('ramp-resume-offramp/rampProviders.resumeOfframp.cta'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow)
  })

  it('shows the resume banner while a local P2P sale is processing', () => {
    enableGates([])

    const { getByTestId } = renderScreen('onramp', {
      tucopramp: { offramp: { status: 'processing' } },
    })

    expect(getByTestId('ramp-resume-offramp')).toBeTruthy()
  })

  it('links to one order list for both ramps', () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP])

    const { getByTestId } = renderScreen('offramp')

    expect(getByTestId('ramp-orders')).toHaveTextContent('rampOrders.entry')
    fireEvent.press(getByTestId('ramp-orders'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrdersScreen)
  })
})
