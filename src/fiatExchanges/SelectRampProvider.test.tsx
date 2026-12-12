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
import { unlockWallet } from 'src/tucopramp/unlock'
import { RecursivePartial, createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/bridgeramp/mentoOracle')
jest.mock('src/tucopramp/unlock')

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
  const props = getMockStackScreenProps(Screens.SelectRampProvider, { direction })
  const result = render(
    <Provider store={store}>
      <SelectRampProvider {...props} />
    </Provider>
  )
  return { ...result, store, navigation: props.navigation }
}

describe('SelectRampProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockOracle.mockResolvedValue(freshOracle)
    jest.mocked(unlockWallet).mockResolvedValue(true)
  })

  it.each(['onramp', 'offramp'] as const)(
    'shows one row per ramp and pay on the %s screen, with its own header and title',
    async (direction) => {
      enableGates(ALL_GATES)

      const { getByText, getByTestId, queryByTestId, navigation } = renderScreen(direction)
      await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())

      expect(navigation.setOptions).toHaveBeenCalledWith({
        headerTitle: `rampProviders.chooser.${direction}.header`,
      })
      expect(getByText(`rampProviders.chooser.${direction}.title`)).toBeTruthy()
      expect(getByTestId('ramp-provider-bridgeramp')).toHaveTextContent(
        'rampProviders.bridgeramp.namerampProviders.bridgeramp.line'
      )
      expect(getByTestId('ramp-provider-tucopramp')).toHaveTextContent(
        'rampProviders.tucopramp.namerampProviders.tucopramp.line'
      )
      expect(getByTestId('ramp-provider-pay')).toHaveTextContent(
        'rampProviders.pay.titlerampProviders.pay.line'
      )
    }
  )

  it('never names the payment providers', () => {
    enableGates(ALL_GATES)

    const { queryByText } = renderScreen('offramp')

    expect(queryByText(/Bridge|Mento|TuCOP Solutions/)).toBeNull()
  })

  it('opens each ramp straight into the screen direction', async () => {
    enableGates(ALL_GATES)

    const offramp = renderScreen('offramp')
    await waitFor(() =>
      expect(offramp.queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull()
    )
    fireEvent.press(offramp.getByTestId('ramp-provider-bridgeramp'))
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'offramp' })
    )
    fireEvent.press(offramp.getByTestId('ramp-provider-tucopramp'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow))
    offramp.unmount()

    const onramp = renderScreen('onramp')
    await waitFor(() =>
      expect(onramp.queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull()
    )
    fireEvent.press(onramp.getByTestId('ramp-provider-bridgeramp'))
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'onramp' })
    )
    fireEvent.press(onramp.getByTestId('ramp-provider-tucopramp'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOnrampFlow))
  })

  it('opens paying to a key from its row', async () => {
    enableGates(ALL_GATES)

    const { getByTestId, queryByTestId } = renderScreen('onramp')

    await waitFor(() => expect(queryByTestId('ramp-provider-pay-checking')).toBeNull())
    fireEvent.press(getByTestId('ramp-provider-pay'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampPay))
  })

  it.each([
    ['ramp-provider-bridgeramp', 'offramp'],
    ['ramp-provider-tucopramp', 'offramp'],
    ['ramp-provider-bridgeramp', 'onramp'],
    ['ramp-provider-tucopramp', 'onramp'],
    ['ramp-provider-pay', 'offramp'],
  ] as const)('stays on the chooser when the PIN is cancelled (%s, %s)', async (row, direction) => {
    enableGates(ALL_GATES)
    jest.mocked(unlockWallet).mockResolvedValue(false)

    const { getByTestId, queryByTestId } = renderScreen(direction)
    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())
    fireEvent.press(getByTestId(row))

    await waitFor(() => expect(unlockWallet).toHaveBeenCalled())
    await act(async () => {
      await Promise.resolve()
    })
    expect(navigate).not.toHaveBeenCalled()
  })

  it('hides a ramp whose gate is off for this direction, and pay while its gate is off', () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])

    const { getByTestId, queryByTestId } = renderScreen('offramp')

    expect(queryByTestId('ramp-provider-tucopramp')).toBeNull()
    expect(queryByTestId('ramp-provider-bridgeramp')).toBeNull()
    expect(queryByTestId('ramp-provider-pay')).toBeNull()
    expect(getByTestId('ramp-provider-none')).toHaveTextContent('rampProviders.noneAvailable')
    expect(queryByTestId('ramp-orders')).toBeNull()
    expect(mockOracle).not.toHaveBeenCalled()
  })

  it('disables TuCOP Ramp and pay outside banking hours and keeps P2P usable', async () => {
    enableGates(ALL_GATES)
    mockOracle.mockResolvedValue({ ...freshOracle, fresh: false, ageSeconds: 22_816 })

    const { getByTestId, queryByTestId } = renderScreen('offramp')

    await waitFor(() =>
      expect(getByTestId('ramp-provider-bridgeramp-note')).toHaveTextContent(
        'rampProviders.unavailableHours'
      )
    )
    expect(getByTestId('ramp-provider-pay-note')).toHaveTextContent(
      'rampProviders.unavailableHours'
    )
    expect(queryByTestId('ramp-provider-tucopramp-note')).toBeNull()
    expect(getByTestId('ramp-provider-bridgeramp')).toBeDisabled()
    expect(getByTestId('ramp-provider-pay')).toBeDisabled()
    await act(async () => {
      fireEvent.press(getByTestId('ramp-provider-bridgeramp'))
      fireEvent.press(getByTestId('ramp-provider-pay'))
    })
    expect(navigate).not.toHaveBeenCalled()

    fireEvent.press(getByTestId('ramp-provider-tucopramp'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow))
  })

  it('retries the availability check right away after an error', async () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP])
    mockOracle.mockRejectedValueOnce(new Error('rpc down'))

    const { getByTestId, queryByTestId } = renderScreen('onramp')

    await waitFor(() =>
      expect(getByTestId('ramp-provider-bridgeramp-note')).toHaveTextContent(
        'rampProviders.unreachableShort'
      )
    )
    expect(mockOracle).toHaveBeenCalledTimes(1)

    await act(async () => {
      fireEvent.press(getByTestId('ramp-provider-bridgeramp-retry'))
    })

    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-note')).toBeNull())
    expect(mockOracle).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())
    fireEvent.press(getByTestId('ramp-provider-bridgeramp'))
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'onramp' })
    )
  })

  it('tracks the chooser opening and the chosen ramp', async () => {
    enableGates(ALL_GATES)

    const { getByTestId, queryByTestId } = renderScreen('offramp')

    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_open, {
      direction: 'offramp',
    })

    fireEvent.press(getByTestId('ramp-provider-tucopramp'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'tucopramp_p2p',
      direction: 'offramp',
    })

    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-checking')).toBeNull())
    fireEvent.press(getByTestId('ramp-provider-bridgeramp'))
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

  it('offers to resume an active P2P sale even when its gate is off', async () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP])

    const { getByTestId, queryByTestId } = renderScreen('offramp', {
      tucopramp: { offramp: { activeCheckStatus: 'done', activeOrderId: 'order-1' } },
    })

    expect(queryByTestId('ramp-provider-tucopramp')).toBeNull()
    expect(getByTestId('ramp-resume-offramp')).toBeTruthy()

    fireEvent.press(getByTestId('ramp-resume-offramp/rampProviders.resumeOfframp.cta'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow))
  })

  it('shows the resume banner while a local P2P sale is processing', () => {
    enableGates([])

    const { getByTestId } = renderScreen('onramp', {
      tucopramp: { offramp: { status: 'processing' } },
    })

    expect(getByTestId('ramp-resume-offramp')).toBeTruthy()
  })

  it('links to one order list for both ramps', () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP])

    const { getByTestId } = renderScreen('offramp')

    expect(getByTestId('ramp-orders')).toHaveTextContent('rampOrders.entry')
    fireEvent.press(getByTestId('ramp-orders'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrdersScreen)
  })
})
