import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { getCopmOracleStatus } from 'src/bridgeramp/mentoOracle'
import { BRIDGE_RAMP_QUIET_RETRY_MS } from 'src/bridgeramp/useBridgeRampAvailability'
import OnrampChooser from 'src/fiatExchanges/OnrampChooser'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { useClientLimitsState } from 'src/tucopramp/clientLimits'
import { checkActiveOfframpOrder } from 'src/tucopramp/saga'
import { unlockWallet } from 'src/tucopramp/unlock'
import { useP2POrderList } from 'src/tucopramp/useP2POrders'
import { RecursivePartial, createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/bridgeramp/mentoOracle')
jest.mock('src/tucopramp/unlock')
jest.mock('src/fiatExchanges/useDirectHistory', () => ({
  useDirectHistory: jest.fn(() => ({ items: [], status: 'loaded' })),
}))
jest.mock('src/tucopramp/useP2POrders', () => ({
  useP2POrderList: jest.fn(() => ({ orders: [], status: 'loaded' })),
}))
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimitsState: jest.fn(() => ({ limits: null, status: 'loaded' })),
}))

const freshOracle = {
  fresh: true,
  lastReportAt: 1_791_579_364,
  ageSeconds: 60,
  expirySeconds: 360,
  copPerUsd: 3195,
}

const ONRAMP_GATES = [
  StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP,
  StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP,
]

const depositAccount = {
  id: 'dep_1',
  product: 'deposit',
  status: 'active',
  deposit_instructions: {
    rail: 'bre_b',
    currency: 'COP',
    bre_b_key: '@key',
    account_holder_name: null,
    bank_name: null,
  },
} as const

function enableGates(gates: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
}

function renderChooser(storeOverrides: RecursivePartial<RootState> = {}) {
  const store = createMockStore(storeOverrides)
  const result = render(
    <Provider store={store}>
      <OnrampChooser />
    </Provider>
  )
  return { ...result, store }
}

// The unlock and the availability check resolve as promises: settle them inside act. Polling
// with waitFor under the fake timers stalls once the rows are up.
async function flush() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

// The price read gets one quiet retry before it shows as not responding.
async function passQuietRetry() {
  await flush()
  await act(async () => {
    jest.advanceTimersByTime(BRIDGE_RAMP_QUIET_RETRY_MS)
  })
  await flush()
}

async function rowsShown(queryByTestId: (id: string) => unknown) {
  await flush()
  expect(queryByTestId('ramp-provider-loading')).toBeNull()
}

describe('OnrampChooser', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getCopmOracleStatus).mockResolvedValue(freshOracle)
    jest.mocked(unlockWallet).mockResolvedValue(true)
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'loaded' })
    jest.mocked(useP2POrderList).mockReturnValue({ orders: [], status: 'loaded' } as any)
    jest.mocked(useDirectHistory).mockReturnValue({ items: [], status: 'loaded' } as any)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('asks for the PIN with the deposit reason and shows the enter PIN state when cancelled', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(unlockWallet).mockResolvedValue(false)

    const { getByTestId } = renderChooser()

    expect(getByTestId('ramp-provider-loading')).toBeTruthy()
    await waitFor(() => expect(getByTestId('deposit-pin-cancelled')).toBeTruthy())
    expect(getByTestId('deposit-pin-cancelled')).toHaveTextContent(
      /rampProviders\.pinCancelled\.title/
    )
    expect(jest.mocked(unlockWallet).mock.calls[0][1]).toBe('rampProviders.pinReason.deposit')
    expect(navigateHome).not.toHaveBeenCalled()
    expect(AppAnalytics.track).not.toHaveBeenCalledWith(
      FiatExchangeEvents.ramp_chooser_open,
      expect.anything()
    )

    fireEvent.press(getByTestId('deposit-pin-cancelled/Home'))
    expect(navigateHome).toHaveBeenCalledTimes(1)

    jest.mocked(unlockWallet).mockResolvedValue(true)
    fireEvent.press(getByTestId('deposit-pin-cancelled/EnterPin'))
    await waitFor(() => expect(unlockWallet).toHaveBeenCalledTimes(2))
  })

  it('holds the signed reads until the wallet is unlocked', async () => {
    enableGates(ONRAMP_GATES)
    let resolveUnlock: (value: boolean) => void = () => undefined
    jest.mocked(unlockWallet).mockReturnValue(
      new Promise((resolve) => {
        resolveUnlock = resolve
      })
    )

    const { store, queryByTestId } = renderChooser()

    expect(useClientLimitsState).toHaveBeenCalledWith('p2p', false, 0)
    expect(store.getActions()).not.toContainEqual(checkActiveOfframpOrder())
    await act(async () => {
      resolveUnlock(true)
    })
    await rowsShown(queryByTestId)
    expect(useClientLimitsState).toHaveBeenCalledWith('p2p', true, 0)
    expect(store.getActions()).toContainEqual(checkActiveOfframpOrder())
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_open, {
      direction: 'onramp',
    })
  })

  it('shows the first-time bank rows, with no exchange or pay row', async () => {
    enableGates([...ONRAMP_GATES, StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP])

    const { getByTestId, getByText, queryByTestId, queryByText } = renderChooser()
    await rowsShown(queryByTestId)

    expect(getByText('rampProviders.chooser.onramp.title')).toBeTruthy()
    expect(getByTestId('ramp-provider-bridgeramp')).toHaveTextContent(
      'rampProviders.bridgeramp.namerampProviders.v5.direct.line'
    )
    expect(getByTestId('ramp-provider-tucopramp')).toHaveTextContent(
      'rampProviders.tucopramp.namerampProviders.v5.p2p.line'
    )
    expect(queryByTestId('ramp-provider-exchange')).toBeNull()
    expect(queryByTestId('ramp-provider-pay')).toBeNull()
    expect(queryByTestId('ramp-provider-bridgeramp-pill')).toBeNull()
    expect(queryByText(/Bridge|Mento|TuCOP Solutions/)).toBeNull()
  })

  it('uses the returning copy once the user has a deposit key', async () => {
    enableGates(ONRAMP_GATES)

    const { getByTestId, queryByTestId } = renderChooser({
      bridgeramp: { deposit: { account: depositAccount } },
    })
    await rowsShown(queryByTestId)

    expect(getByTestId('ramp-provider-bridgeramp')).toHaveTextContent(
      /rampProviders.v5.direct.lineReturning/
    )
    expect(useDirectHistory).toHaveBeenCalledWith(true, true)
  })

  it('marks the service of the last completed top-up', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(useP2POrderList).mockReturnValue({
      orders: [
        {
          id: 'ord_1',
          order_type: 'onramp',
          status: 'COMPLETED',
          created_at: '2026-12-01T10:00:00Z',
          gross_amount_cop: 100000,
        },
      ],
      status: 'loaded',
    } as any)

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    expect(getByTestId('ramp-provider-tucopramp-pill')).toHaveTextContent(
      'rampProviders.v5.lastUsed'
    )
    expect(queryByTestId('ramp-provider-bridgeramp-pill')).toBeNull()
  })

  it('opens each service after the PIN check and tracks the choice', async () => {
    enableGates(ONRAMP_GATES)

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    fireEvent.press(getByTestId('ramp-provider-bridgeramp'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'onramp' })
    fireEvent.press(getByTestId('ramp-provider-tucopramp'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOnrampFlow)
  })

  it('tries the price once more, quietly, before showing it as not responding', async () => {
    jest.useFakeTimers()
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockRejectedValueOnce(new Error('backend restarting'))

    const { getByTestId, queryByTestId } = renderChooser()
    await flush()
    expect(getByTestId('ramp-provider-loading')).toBeTruthy()

    await act(async () => {
      jest.advanceTimersByTime(BRIDGE_RAMP_QUIET_RETRY_MS)
    })
    await flush()
    expect(queryByTestId('ramp-provider-bridgeramp-note')).toBeNull()
    expect(getByTestId('ramp-provider-bridgeramp')).not.toBeDisabled()
    expect(getCopmOracleStatus).toHaveBeenCalledTimes(2)
    jest.useRealTimers()
  })

  it('puts the usable service first when the other one is unavailable', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })

    const { getAllByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    expect(
      getAllByTestId(/^ramp-provider-(tucopramp|bridgeramp)$/).map((row) => row.props.testID)
    ).toEqual(['ramp-provider-tucopramp', 'ramp-provider-bridgeramp'])
  })

  it('keeps Rampa Externa first when both services work', async () => {
    enableGates(ONRAMP_GATES)

    const { getAllByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    expect(
      getAllByTestId(/^ramp-provider-(tucopramp|bridgeramp)$/).map((row) => row.props.testID)
    ).toEqual(['ramp-provider-bridgeramp', 'ramp-provider-tucopramp'])
  })

  it('keeps Rampa Externa open on a closed pesos price when Recargar en Dolares is on', async () => {
    enableGates([...ONRAMP_GATES, StatsigFeatureGates.SHOW_USDCRAMP_ONRAMP])
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    expect(queryByTestId('ramp-provider-bridgeramp-note')).toBeNull()
    expect(getByTestId('ramp-provider-bridgeramp')).not.toBeDisabled()
  })

  it('marks P2P TuCOP unavailable with its reason when the level is blocked', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(useClientLimitsState).mockReturnValue({
      status: 'loaded',
      limits: { blocked: true, services: {} } as any,
    })
    const { getByTestId } = renderChooser()
    await flush()
    expect(getByTestId('ramp-provider-tucopramp')).toBeDisabled()
    expect(getByTestId('ramp-provider-tucopramp-note')).toHaveTextContent(
      'clientLimits.blockedShort'
    )
  })

  it('keeps the way back into an open purchase when the level is blocked', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(useClientLimitsState).mockReturnValue({
      status: 'loaded',
      limits: { blocked: true, services: {} } as any,
    })
    const { getByTestId, store } = renderChooser({
      tucopramp: { onramp: { status: 'awaiting-proof-upload' } },
    } as any)
    await flush()
    expect(getByTestId('ramp-provider-tucopramp')).toBeDisabled()
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({ type: 'tucopramp/checkActiveOnrampOrder' })
    )
    await act(async () => {
      fireEvent.press(getByTestId('ramp-resume-onramp'))
    })
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOnrampFlow)
  })

  it('offers no purchase to resume when none is open', async () => {
    enableGates(ONRAMP_GATES)
    const { queryByTestId } = renderChooser()
    await flush()
    expect(queryByTestId('ramp-resume-onramp')).toBeNull()
  })

  it('marks P2P TuCOP unavailable when buying is not available at the level', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(useClientLimitsState).mockReturnValue({
      status: 'loaded',
      limits: { blocked: false, services: { p2p_onramp: { available: false } } } as any,
    })
    const { getByTestId } = renderChooser()
    await flush()
    expect(getByTestId('ramp-provider-tucopramp')).toBeDisabled()
    expect(getByTestId('ramp-provider-tucopramp-note')).toHaveTextContent(
      'clientLimits.notAvailableShort'
    )
  })

  it('marks TuCOP Ramp unavailable when it cannot be checked and retries it', async () => {
    jest.useFakeTimers()
    enableGates(ONRAMP_GATES)
    jest
      .mocked(getCopmOracleStatus)
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockRejectedValueOnce(new Error('rpc down'))

    const { getByTestId, queryByTestId } = renderChooser()
    await passQuietRetry()

    expect(getByTestId('ramp-provider-bridgeramp-note')).toHaveTextContent(
      'rampProviders.v5.notResponding'
    )
    expect(getByTestId('ramp-provider-bridgeramp-pill')).toHaveTextContent(
      'rampProviders.v5.unavailable'
    )
    expect(getByTestId('ramp-provider-bridgeramp')).toBeDisabled()
    expect(getByTestId('ramp-provider-tucopramp')).not.toBeDisabled()

    await act(async () => {
      fireEvent.press(getByTestId('ramp-provider-bridgeramp-retry'))
    })
    await flush()
    expect(queryByTestId('ramp-provider-bridgeramp-note')).toBeNull()
  })

  it('shows the no-options state when neither service can be used', async () => {
    jest.useFakeTimers()
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockRejectedValue(new Error('rpc down'))
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'unreachable' })

    const { getByTestId, queryByTestId } = renderChooser()

    await passQuietRetry()
    expect(getByTestId('ramp-provider-none')).toBeTruthy()
    expect(queryByTestId('ramp-provider-none/Receive')).toBeNull()
    expect(queryByTestId('ramp-provider-none/Home')).toBeNull()
    expect(getByTestId('ramp-provider-none/Retry')).toBeTruthy()
  })

  it('shows the no-options state with a way home when both services are off', async () => {
    enableGates([])

    const { getByTestId, queryByTestId } = renderChooser()
    await waitFor(() => expect(getByTestId('ramp-provider-none')).toBeTruthy())

    expect(getByTestId('ramp-provider-none')).toHaveTextContent(/rampProviders\.v5\.none\.body$/)
    expect(queryByTestId('ramp-provider-exchange')).toBeNull()
    expect(queryByTestId('ramp-provider-none/Retry')).toBeNull()
    fireEvent.press(getByTestId('ramp-provider-none/Home'))
    expect(navigateHome).toHaveBeenCalled()
    expect(getCopmOracleStatus).not.toHaveBeenCalled()
  })

  it('compares the services in the which-one sheet without limits', async () => {
    enableGates(ONRAMP_GATES)

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    fireEvent.press(getByTestId('ramp-which-one'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_which_one_open, {
      direction: 'onramp',
    })
    expect(getByTestId('RampWhichOne/Direct')).toHaveTextContent(
      'rampProviders.bridgeramp.namerampProviders.bridgeramp.timingrampProviders.v5.sheet.directHowrampProviders.bridgeramp.cost'
    )
    expect(getByTestId('RampWhichOne/P2P')).toHaveTextContent(
      'rampProviders.tucopramp.namerampProviders.tucopramp.timingrampProviders.v5.sheet.p2pHowrampProviders.tucopramp.cost'
    )
    expect(queryByTestId('RampWhichOne/Limits/p2p')).toBeNull()
  })

  it('shows one line per service and no in-body links', async () => {
    enableGates(ONRAMP_GATES)

    const { queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    expect(queryByTestId('ramp-orders')).toBeNull()
    expect(queryByTestId('ramp-view-level')).toBeNull()
  })

  it('asks for the PIN with the service name when a service is opened', async () => {
    enableGates(ONRAMP_GATES)

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    fireEvent.press(getByTestId('ramp-provider-tucopramp'))
    await flush()
    expect(jest.mocked(unlockWallet).mock.calls[1][1]).toBe(
      'rampProviders.pinReason.openService, {"service":"rampProviders.tucopramp.name"}'
    )
  })

  it('says Pesos are not possible now when the pesos price is closed, with no retry', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })

    const { getByTestId, queryByTestId } = renderChooser()

    await waitFor(() => expect(getByTestId('ramp-provider-bridgeramp')).toBeDisabled())
    expect(getByTestId('ramp-provider-bridgeramp-pill')).toHaveTextContent(
      'rampProviders.v5.unavailable'
    )
    expect(getByTestId('ramp-provider-bridgeramp-note')).toHaveTextContent(
      'rampProviders.v5.pesosNotNow'
    )
    expect(getByTestId('ramp-provider-bridgeramp').props.accessibilityLabel).toContain(
      'rampProviders.v5.unavailable'
    )
    expect(queryByTestId('ramp-provider-bridgeramp-retry')).toBeNull()
    expect(getByTestId('ramp-provider-tucopramp')).not.toBeDisabled()
  })

  it('names the off-hours service in the no-options state and offers no retry for it alone', async () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP])
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })

    const { getByTestId, queryByTestId } = renderChooser()

    await waitFor(() => expect(getByTestId('ramp-provider-none')).toBeTruthy())
    expect(getByTestId('ramp-provider-none')).toHaveTextContent(
      /rampProviders\.v5\.none\.bodyOffHours$/
    )
    expect(queryByTestId('ramp-provider-none/Retry')).toBeNull()
    expect(getByTestId('ramp-provider-none/Home')).toBeTruthy()
  })

  it('says the services are not responding when both fail', async () => {
    jest.useFakeTimers()
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockRejectedValue(new Error('rpc down'))
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'unreachable' })

    const { getByTestId } = renderChooser()

    await passQuietRetry()
    expect(getByTestId('ramp-provider-none')).toBeTruthy()
    expect(getByTestId('ramp-provider-none')).toHaveTextContent(
      /rampProviders\.v5\.none\.bodyUnreachableBoth/
    )
    expect(getByTestId('ramp-provider-none/Retry')).toBeTruthy()
  })

  it('names the one service that is on when it does not respond', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'unreachable' })

    const { getByTestId } = renderChooser()

    await waitFor(() => expect(getByTestId('ramp-provider-none')).toBeTruthy())
    expect(getByTestId('ramp-provider-none')).toHaveTextContent(
      /rampProviders\.v5\.none\.bodyUnreachable, \{"service":"rampProviders\.tucopramp\.name"\}/
    )
  })

  it('describes only the services that are on in the which-one sheet', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP])

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    expect(getByTestId('RampWhichOne/P2P')).toHaveTextContent(/rampProviders\.v5\.sheet\.p2pHow/)
    expect(queryByTestId('RampWhichOne/Direct')).toBeNull()
  })

  it('opens Tu nivel from the which-one sheet', async () => {
    enableGates(ONRAMP_GATES)

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    fireEvent.press(getByTestId('RampWhichOne/ViewLevel'))
    expect(navigate).toHaveBeenCalledWith(Screens.RampLevelScreen)
  })
})
