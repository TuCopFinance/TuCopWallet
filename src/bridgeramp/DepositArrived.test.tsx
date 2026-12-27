import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import DepositArrived from 'src/bridgeramp/DepositArrived'
import {
  checkBridgeRampDeposit,
  keepBridgeRampDepositInUsdc,
  retryBridgeRampDepositConversion,
} from 'src/bridgeramp/saga'
import { initialState as bridgerampInitialState, depositDoneDismissed } from 'src/bridgeramp/slice'
import { useDepositRoute } from 'src/bridgeramp/depositRoute'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { createMockStore, getMockStackScreenProps, RecursivePartial } from 'test/utils'

jest.mock('src/bridgeramp/depositRoute', () => ({
  ...jest.requireActual('src/bridgeramp/depositRoute'),
  useDepositRoute: jest.fn(),
}))
jest.mock('src/analytics/AppAnalytics')

const FLOW = 'dep-dep_1-1'
const pending = { usdcAmount: '20000000', flowId: FLOW }

function state(
  deposit: RecursivePartial<RootState['bridgeramp']['deposit']> = {},
  swap: RecursivePartial<RootState['bridgeramp']['swap']> = {}
) {
  return {
    ...bridgerampInitialState,
    deposit: {
      ...bridgerampInitialState.deposit,
      status: 'ready',
      usdcBaseline: '0',
      pending,
      ...deposit,
    },
    swap: { ...bridgerampInitialState.swap, ...swap },
  } as RootState['bridgeramp']
}

function renderArrived(bridgeramp: RootState['bridgeramp']) {
  const store = createMockStore({ bridgeramp })
  const utils = render(
    <Provider store={store}>
      <DepositArrived {...getMockStackScreenProps(Screens.DepositArrived)} />
    </Provider>
  )
  return { ...utils, store }
}

describe('DepositArrived', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useDepositRoute).mockReturnValue({
      state: 'ready',
      quote: { amountOut: BigInt('79000000000000000000000') } as any,
    })
  })

  it('shows what arrived and the pesos at the current rate, without converting', () => {
    const { getByTestId, store } = renderArrived(state())

    expect(getByTestId('deposit-arrived-usd/Value')).toHaveTextContent(
      `US$${new BigNumber(20).toFormat(2)}`
    )
    expect(getByTestId('deposit-arrived-approx/Value')).toHaveTextContent(
      `COP$${new BigNumber(79000).toFormat(0)}`
    )
    expect(useDepositRoute).toHaveBeenCalledWith(
      expect.any(String),
      BigInt(20000000),
      expect.any(Number),
      0
    )
    expect(store.getActions()).toEqual([checkBridgeRampDeposit()])
  })

  it('shows what the change to Pesos costs, and no row when it cannot be told', () => {
    jest.mocked(useDepositRoute).mockReturnValue({
      state: 'ready',
      quote: {
        amountOut: BigInt('79000000000000000000000'),
        priceCost: {
          percent: '0.8',
          limitPercent: '0.3',
          measured: false,
          side: 'buy',
          amount: '640',
        },
      } as any,
    })
    const { getByTestId, unmount } = renderArrived(state())
    expect(getByTestId('deposit-arrived-price-cost/Value')).toHaveTextContent(
      /swapFlow\.review\.lossAtLeast.*"percent":"0,8"/
    )
    fireEvent.press(getByTestId('deposit-arrived-details/Toggle'))
    expect(getByTestId('LineItemRow/deposit-arrived-loss-amount')).toHaveTextContent(
      /swapFlow\.review\.lossAmountAtLeast.*COP\$640/
    )
    unmount()
    jest.mocked(useDepositRoute).mockReturnValue({
      state: 'ready',
      quote: { amountOut: BigInt('79000000000000000000000'), priceCost: null } as any,
    })
    const blind = renderArrived(state())
    expect(blind.queryByTestId('deposit-arrived-price-cost')).toBeNull()
    fireEvent.press(blind.getByTestId('deposit-arrived-details/Toggle'))
    expect(blind.getByTestId('LineItemRow/deposit-arrived-details/LossUnmeasured')).toBeTruthy()
  })

  it('converts only on the tap (the saga asks for the PIN)', () => {
    const { getByTestId, store } = renderArrived(state())
    fireEvent.press(getByTestId('deposit-arrived-convert'))
    expect(store.getActions()).toContainEqual(retryBridgeRampDepositConversion())
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_deposit_convert_tap)
  })

  it('keeps the dollars with the secondary button', () => {
    const { getByTestId, store } = renderArrived(state())
    fireEvent.press(getByTestId('deposit-arrived-keep'))
    expect(store.getActions()).toContainEqual(keepBridgeRampDepositInUsdc())
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_deposit_keep_usdc)
  })

  it('disables both buttons while a conversion runs', () => {
    const { getByTestId } = renderArrived(state({ converting: true }))
    expect(getByTestId('deposit-arrived-convert')).toBeDisabled()
    expect(getByTestId('deposit-arrived-keep')).toBeDisabled()
  })

  it('says the change to pesos is closed when the market is closed', () => {
    jest.mocked(useDepositRoute).mockReturnValue({ state: 'unavailable' })
    const { getByTestId } = renderArrived(
      state({}, { status: 'failed', errorCode: 'market_closed', flowId: FLOW })
    )
    expect(getByTestId('deposit-arrived-closed')).toHaveTextContent('bridgeramp.v5.closed.title')
    expect(getByTestId('deposit-arrived-closed/Done')).toHaveTextContent(
      'bridgeramp.v5.closed.later'
    )
    expect(getByTestId('deposit-arrived-keep')).toBeTruthy()
    fireEvent.press(getByTestId('deposit-arrived-closed/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('goes back to the convert screen once a route prices it again after a closed tap', () => {
    const { getByTestId, queryByTestId, store } = renderArrived(
      state({}, { status: 'failed', errorCode: 'market_closed', flowId: FLOW })
    )
    expect(useDepositRoute).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(BigInt),
      expect.any(Number),
      // Fresh past the cache after the closed tap.
      1
    )
    expect(queryByTestId('deposit-arrived-closed')).toBeNull()
    fireEvent.press(getByTestId('deposit-arrived-convert'))
    expect(store.getActions()).toContainEqual(retryBridgeRampDepositConversion())
  })

  it('shows the closed state before a tap when no route prices the conversion', () => {
    jest.mocked(useDepositRoute).mockReturnValue({ state: 'unavailable' })
    const { getByTestId, queryByTestId } = renderArrived(state())
    expect(getByTestId('deposit-arrived-closed')).toHaveTextContent('bridgeramp.v5.closed.body')
    expect(queryByTestId('deposit-arrived-convert')).toBeNull()
    // Keeping the dollars never depends on a quote.
    expect(getByTestId('deposit-arrived-keep')).toBeEnabled()
  })

  it('offers retry and keep after a failed conversion', () => {
    const { getByTestId, store } = renderArrived(
      state({}, { status: 'failed', errorCode: 'reverted', flowId: FLOW })
    )
    expect(getByTestId('deposit-arrived-failed')).toHaveTextContent(
      'bridgeramp.v5.convertFailed.title'
    )
    fireEvent.press(getByTestId('deposit-arrived-retry'))
    expect(store.getActions()).toContainEqual(retryBridgeRampDepositConversion())
    expect(getByTestId('deposit-arrived-keep')).toBeTruthy()
  })

  it('says the network fee is the cause and offers no retry when there is not enough for it', () => {
    const { getByTestId, queryByTestId, store } = renderArrived(
      state({}, { status: 'failed', errorCode: 'insufficient_gas', flowId: FLOW })
    )
    expect(getByTestId('deposit-arrived-no-gas')).toHaveTextContent(
      'bridgeramp.v5.convertNoGas.title'
    )
    expect(queryByTestId('deposit-arrived-retry')).toBeNull()
    fireEvent.press(getByTestId('deposit-arrived-keep'))
    expect(store.getActions()).toContainEqual(keepBridgeRampDepositInUsdc())
    fireEvent.press(getByTestId('deposit-arrived-no-gas/Later'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('does not offer to keep the dollars while a broadcast conversion may still land', () => {
    const { getByTestId, queryByTestId } = renderArrived(
      state({}, { status: 'failed', errorCode: 'receipt_unknown', flowId: FLOW })
    )
    expect(getByTestId('deposit-arrived-retry')).toBeTruthy()
    expect(queryByTestId('deposit-arrived-keep')).toBeNull()
  })

  it('goes home when nothing is waiting', () => {
    renderArrived(state({ pending: null }))
    expect(navigateHome).toHaveBeenCalled()
  })

  const donePesos = {
    kind: 'pesos' as const,
    usdcAmount: '20000000',
    copmAmount: '79000000000000000000000',
    txHash: '0xabc',
    arrivedAt: 1_700_000_000_000,
    at: 1_700_000_300_000,
  }

  it('shows the stored done state with the pesos and clears it on Listo', () => {
    const { getByTestId, store } = renderArrived(state({ pending: null, done: donePesos }))
    expect(getByTestId('deposit-arrived-done')).toHaveTextContent(
      `rampCommon.doneDeposit.title, {"amount":"COP$${new BigNumber(79000).toFormat(0)}"}`
    )
    expect(getByTestId('deposit-arrived-done')).toHaveTextContent('bridgeramp.v5.arrived.arrivedAt')
    expect(navigateHome).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('deposit-arrived-done/Done'))
    expect(store.getActions()).toContainEqual(depositDoneDismissed())
    expect(navigateHome).toHaveBeenCalledTimes(1)
  })

  it('opens the activity from the done state', () => {
    const { getByTestId, store } = renderArrived(state({ pending: null, done: donePesos }))
    expect(getByTestId('deposit-arrived-done/Activity')).toHaveTextContent(
      'bridgeramp.v5.arrived.viewInActivity'
    )
    fireEvent.press(getByTestId('deposit-arrived-done/Activity'))
    expect(store.getActions()).toContainEqual(depositDoneDismissed())
    expect(navigate).toHaveBeenCalledWith(Screens.TabActivity)
  })

  it('shows dollars that arrived for a Dolares choice, with nothing to convert', () => {
    const { getByTestId, queryByTestId } = renderArrived(
      state({
        pending: null,
        done: { ...donePesos, kind: 'dollars', copmAmount: null, txHash: null },
      })
    )
    expect(getByTestId('deposit-arrived-done')).toHaveTextContent(
      'bridgeramp.v5.arrivedDollars.title'
    )
    expect(queryByTestId('deposit-arrived-convert')).toBeNull()
    expect(queryByTestId('deposit-arrived-keep')).toBeNull()
  })

  it('shows when the dollars arrived', () => {
    const { getByTestId } = renderArrived(
      state({ pending: { ...pending, detectedAt: 1_700_000_000_000 } })
    )
    expect(getByTestId('deposit-arrived-at')).toHaveTextContent('bridgeramp.v5.arrived.arrivedAt')
    expect(getByTestId('deposit-arrived-at')).toHaveTextContent(
      'bridgeramp.v5.arrived.inDollarsUntil'
    )
  })

  it('says "today at" for dollars that arrived today', () => {
    const { getByTestId } = renderArrived(
      state({ pending: { ...pending, detectedAt: Date.now() } })
    )
    expect(getByTestId('deposit-arrived-at')).toHaveTextContent(
      'bridgeramp.v5.arrived.arrivedToday'
    )
  })
})
