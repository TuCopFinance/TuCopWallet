import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { getCopmOracleStatus } from 'src/bridgeramp/mentoOracle'
import OnrampChooser from 'src/fiatExchanges/OnrampChooser'
import { useDirectHistory } from 'src/fiatExchanges/useDirectHistory'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { ClientLimitsHalf, useClientLimitsState } from 'src/tucopramp/clientLimits'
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

const p2pLimits: ClientLimitsHalf = {
  level: 1,
  level_name: 'nuevo',
  manual: false,
  blocked: false,
  next_level: null,
  services: {
    p2p_onramp: {
      currency: 'COP',
      available: true,
      min_per_operation: '20000',
      max_per_operation: '500000',
      day: { limit: '1000000', used: '0', remaining: '1000000' },
      month: { limit: '3000000', used: '0', remaining: '3000000' },
      open_operations: null,
    },
  },
}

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

  it('shows the first-time rows, the exchange row and no pay row', async () => {
    enableGates([...ONRAMP_GATES, StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP])

    const { getByTestId, getByText, queryByTestId, queryByText } = renderChooser()
    await rowsShown(queryByTestId)

    expect(getByText('rampProviders.chooser.onramp.title')).toBeTruthy()
    expect(getByTestId('ramp-provider-bridgeramp')).toHaveTextContent(
      'rampProviders.bridgeramp.namerampProviders.v5.direct.headlinerampProviders.v5.direct.body'
    )
    expect(getByTestId('ramp-provider-tucopramp')).toHaveTextContent(
      'rampProviders.tucopramp.namerampProviders.v5.p2p.headlinerampProviders.v5.p2p.body'
    )
    expect(getByTestId('ramp-provider-exchange')).toBeTruthy()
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
      /rampProviders.v5.direct.headlineReturning/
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
    fireEvent.press(getByTestId('ramp-provider-exchange'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_select, {
      ramp: 'exchange',
      direction: 'onramp',
    })
  })

  it('marks TuCOP Ramp unavailable when it cannot be checked and retries it', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockRejectedValueOnce(new Error('rpc down'))

    const { getByTestId, queryByTestId } = renderChooser()

    await waitFor(() =>
      expect(getByTestId('ramp-provider-bridgeramp-note')).toHaveTextContent(
        'rampProviders.unreachableShort'
      )
    )
    expect(getByTestId('ramp-provider-bridgeramp-pill')).toHaveTextContent(
      'rampProviders.v5.unavailable'
    )
    expect(getByTestId('ramp-provider-bridgeramp')).toBeDisabled()
    expect(getByTestId('ramp-provider-tucopramp')).not.toBeDisabled()

    await act(async () => {
      fireEvent.press(getByTestId('ramp-provider-bridgeramp-retry'))
    })
    await waitFor(() => expect(queryByTestId('ramp-provider-bridgeramp-note')).toBeNull())
  })

  it('shows the no-options state when neither service can be used', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockRejectedValue(new Error('rpc down'))
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'unreachable' })

    const { getByTestId } = renderChooser()

    await waitFor(() => expect(getByTestId('ramp-provider-none')).toBeTruthy())
    fireEvent.press(getByTestId('ramp-provider-none/Receive'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
  })

  it('still offers the exchange row when both services are off', async () => {
    enableGates([])

    const { getByTestId, queryByTestId } = renderChooser()
    await flush()

    expect(queryByTestId('ramp-provider-none')).toBeNull()
    expect(queryByTestId('ramp-provider-bridgeramp')).toBeNull()
    expect(queryByTestId('ramp-provider-tucopramp')).toBeNull()
    fireEvent.press(getByTestId('ramp-provider-exchange'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
    expect(getCopmOracleStatus).not.toHaveBeenCalled()
  })

  it('shows the client limits in the which-one sheet only when the backend returns them', async () => {
    enableGates(ONRAMP_GATES)
    jest
      .mocked(useClientLimitsState)
      .mockImplementation((half) =>
        half === 'p2p' ? { limits: p2pLimits, status: 'loaded' } : { limits: null, status: 'idle' }
      )

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    fireEvent.press(getByTestId('ramp-which-one'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_which_one_open, {
      direction: 'onramp',
    })
    expect(getByTestId('RampWhichOne/Limits/p2p/min')).toHaveTextContent('COP$20,000')
    expect(getByTestId('RampWhichOne/Limits/p2p/month')).toHaveTextContent('COP$3,000,000')
    expect(queryByTestId('RampWhichOne/Limits/direct')).toBeNull()
  })

  it('shows no limit rows when none were returned', async () => {
    enableGates(ONRAMP_GATES)

    const { queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    expect(queryByTestId('RampWhichOne/Limits/p2p')).toBeNull()
    expect(queryByTestId('RampWhichOne/Limits/direct')).toBeNull()
  })

  it('links to the order list', async () => {
    enableGates(ONRAMP_GATES)

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    fireEvent.press(getByTestId('ramp-orders'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrdersScreen)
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

  it('says Rampa Externa works in banking hours when the pesos price is closed, with no retry', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockResolvedValue({ ...freshOracle, fresh: false })

    const { getByTestId, queryByTestId } = renderChooser()

    await waitFor(() =>
      expect(getByTestId('ramp-provider-bridgeramp-note')).toHaveTextContent(
        'rampProviders.bridgeramp.outsideHours'
      )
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
  })

  it('says the services are not responding when both fail', async () => {
    enableGates(ONRAMP_GATES)
    jest.mocked(getCopmOracleStatus).mockRejectedValue(new Error('rpc down'))
    jest.mocked(useClientLimitsState).mockReturnValue({ limits: null, status: 'unreachable' })

    const { getByTestId } = renderChooser()

    await waitFor(() => expect(getByTestId('ramp-provider-none')).toBeTruthy())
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

    expect(getByTestId('RampWhichOne/P2P')).toHaveTextContent(/rampProviders\.v5\.sheet\.p2pBody/)
    expect(queryByTestId('RampWhichOne/Direct')).toBeNull()
  })

  it('opens Tu nivel from the chooser', async () => {
    enableGates(ONRAMP_GATES)

    const { getByTestId, queryByTestId } = renderChooser()
    await rowsShown(queryByTestId)

    fireEvent.press(getByTestId('ramp-view-level'))
    expect(navigate).toHaveBeenCalledWith(Screens.RampLevelScreen)
  })
})
