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
import { initialState as bridgerampInitialState } from 'src/bridgeramp/slice'
import { useBridgeRampAvailability } from 'src/bridgeramp/useBridgeRampAvailability'
import { useMentoQuote } from 'src/bridgeramp/useMentoQuote'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { createMockStore, getMockStackScreenProps, RecursivePartial } from 'test/utils'

jest.mock('src/bridgeramp/useBridgeRampAvailability')
jest.mock('src/bridgeramp/useMentoQuote')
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
    jest.mocked(useBridgeRampAvailability).mockReturnValue({ state: 'available' } as any)
    jest.mocked(useMentoQuote).mockReturnValue({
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
    expect(useMentoQuote).toHaveBeenCalledWith('usdcToCopm', BigInt(20000000), expect.any(Number))
    expect(store.getActions()).toEqual([checkBridgeRampDeposit()])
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
    const { getByTestId } = renderArrived(
      state({}, { status: 'failed', errorCode: 'market_closed', flowId: FLOW })
    )
    expect(getByTestId('deposit-arrived-closed')).toBeTruthy()
    expect(getByTestId('deposit-arrived-timeline/0/done')).toBeTruthy()
    expect(getByTestId('deposit-arrived-keep')).toBeTruthy()
    fireEvent.press(getByTestId('deposit-arrived-closed/Done'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('shows the closed state before a tap when the oracle is out of hours', () => {
    jest.mocked(useBridgeRampAvailability).mockReturnValue({ state: 'unavailable' } as any)
    const { getByTestId, queryByTestId } = renderArrived(state())
    expect(getByTestId('deposit-arrived-closed')).toBeTruthy()
    expect(queryByTestId('deposit-arrived-convert')).toBeNull()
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

  it('shows the done state with the pesos once the conversion confirms', () => {
    const store = createMockStore({ bridgeramp: state() })
    const { getByTestId, rerender } = render(
      <Provider store={store}>
        <DepositArrived {...getMockStackScreenProps(Screens.DepositArrived)} />
      </Provider>
    )
    const confirmed = createMockStore({
      bridgeramp: state(
        { pending: null },
        {
          status: 'confirmed',
          flowId: FLOW,
          direction: 'usdcToCopm',
          quotedAmountOut: '79000000000000000000000',
          swapTxHash: '0xabc',
        }
      ),
    })
    rerender(
      <Provider store={confirmed}>
        <DepositArrived {...getMockStackScreenProps(Screens.DepositArrived)} />
      </Provider>
    )

    expect(getByTestId('deposit-arrived-done')).toHaveTextContent(
      `rampCommon.doneDeposit.title, {"amount":"COP$${new BigNumber(79000).toFormat(0)}"}`
    )
    expect(navigateHome).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('deposit-arrived-done/Activity'))
    expect(navigate).toHaveBeenCalledWith(Screens.TabActivity)
  })
})
