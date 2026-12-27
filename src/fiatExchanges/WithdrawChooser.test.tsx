import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { getCopmOracleStatus } from 'src/bridgeramp/mentoOracle'
import WithdrawChooser from 'src/fiatExchanges/WithdrawChooser'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { NetworkId } from 'src/transactions/types'
import { checkActiveOfframpOrder } from 'src/tucopramp/saga'
import { unlockWallet } from 'src/tucopramp/unlock'
import networkConfig from 'src/web3/networkConfig'
import { RecursivePartial, createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/bridgeramp/mentoOracle')
jest.mock('src/tucopramp/unlock')
jest.mock('src/fiatExchanges/WithdrawEnterAmount', () => {
  const { View } = jest.requireActual('react-native')
  const { createElement } = jest.requireActual('react')
  return {
    __esModule: true,
    default: ({ notice }: { notice?: unknown }) =>
      createElement(View, { testID: 'WithdrawEnterAmount' }, notice),
  }
})

const freshOracle = {
  fresh: true,
  lastReportAt: 1_791_579_364,
  ageSeconds: 60,
  expirySeconds: 360,
  copPerUsd: 3195,
}

const OFFRAMP_GATES = [
  StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
  StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
]

function token(tokenId: string, symbol: string, decimals: number, balance: string) {
  return {
    name: symbol,
    networkId: NetworkId['celo-mainnet'],
    tokenId,
    address: tokenId.split(':')[1],
    symbol,
    decimals,
    balance,
    priceUsd: '1',
    priceFetchedAt: Date.now(),
  }
}

function balances(copm: string, usdc: string): RecursivePartial<RootState> {
  return {
    tokens: {
      tokenBalances: {
        [networkConfig.copmTokenId]: token(networkConfig.copmTokenId, 'COPm', 18, copm),
        [networkConfig.usdcTokenId]: token(networkConfig.usdcTokenId, 'USDC', 6, usdc),
      },
    },
  }
}

const checked: RecursivePartial<RootState> = {
  tucopramp: { offramp: { activeCheckStatus: 'done', activeOrderId: null } },
}

function enableGates(gates: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
}

function renderChooser(...overrides: RecursivePartial<RootState>[]) {
  const merged: any = {}
  for (const o of overrides) {
    for (const [k, v] of Object.entries(o)) merged[k] = { ...(merged[k] ?? {}), ...(v as any) }
  }
  const store = createMockStore(merged)
  const result = render(
    <Provider store={store}>
      <WithdrawChooser />
    </Provider>
  )
  return { ...result, store }
}

async function flush() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

describe('WithdrawChooser', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getCopmOracleStatus).mockResolvedValue(freshOracle)
    jest.mocked(unlockWallet).mockResolvedValue(true)
  })

  it('asks for the PIN on entry with the withdraw reason', async () => {
    enableGates(OFFRAMP_GATES)
    renderChooser(balances('100', '0'), checked)
    await flush()
    expect(jest.mocked(unlockWallet).mock.calls[0][1]).toBe('rampProviders.pinReason.withdraw')
  })

  it('runs no signed check before the wallet is unlocked', async () => {
    enableGates(OFFRAMP_GATES)
    let resolveUnlock: (value: boolean) => void = () => undefined
    jest.mocked(unlockWallet).mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveUnlock = resolve
      })
    )
    const { store, getByTestId } = renderChooser(balances('100', '0'))
    await flush()
    expect(getByTestId('withdraw-loading')).toBeTruthy()
    expect(store.getActions()).not.toContainEqual(checkActiveOfframpOrder())

    await act(async () => {
      resolveUnlock(true)
    })
    await flush()
    expect(store.getActions()).toContainEqual(checkActiveOfframpOrder())
  })

  it('shows the PIN cancelled state, asks again or goes home', async () => {
    enableGates(OFFRAMP_GATES)
    jest.mocked(unlockWallet).mockResolvedValue(false)
    const { getByTestId, store } = renderChooser(balances('100', '0'), checked)
    await flush()
    expect(getByTestId('withdraw-pin-cancelled')).toBeTruthy()
    expect(store.getActions()).not.toContainEqual(checkActiveOfframpOrder())

    fireEvent.press(getByTestId('withdraw-pin-cancelled/Home'))
    expect(navigateHome).toHaveBeenCalled()

    jest.mocked(unlockWallet).mockResolvedValue(true)
    fireEvent.press(getByTestId('withdraw-pin-cancelled/EnterPin'))
    await flush()
    expect(unlockWallet).toHaveBeenCalledTimes(2)
  })

  const activeP2P: RecursivePartial<RootState> = {
    tucopramp: {
      offramp: {
        activeCheckStatus: 'done',
        activeOrderId: 'ord_1',
        activeOrderDetail: {
          id: 'ord_1',
          gross_amount_cop: 50000,
          created_at: '2026-12-13T10:00:00Z',
          payout: { method: 'bre_b_key', bre_b_key: '@juan' },
        } as any,
      },
    },
  }

  it('keeps Retirar open with the other service when a P2P withdrawal is open', async () => {
    enableGates(OFFRAMP_GATES)
    const { getByTestId, queryByText } = renderChooser(balances('100', '0'), activeP2P)
    await flush()
    expect(queryByText('rampWithdraw.active.title')).toBeNull()
    expect(getByTestId('WithdrawEnterAmount')).toBeTruthy()
    fireEvent.press(getByTestId('WithdrawEnterAmount/ActiveP2P'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow)
  })

  it('shows the active withdrawal and opens it', async () => {
    enableGates([StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP])
    const { getByTestId, getByText, queryByTestId } = renderChooser(balances('100', '0'), {
      tucopramp: {
        offramp: {
          activeCheckStatus: 'done',
          activeOrderId: 'ord_1',
          activeOrderDetail: {
            id: 'ord_1',
            gross_amount_cop: 50000,
            created_at: '2026-12-13T10:00:00Z',
            payout: { method: 'bre_b_key', bre_b_key: '@juan' },
          } as any,
        },
      },
    })
    await flush()
    expect(getByText('rampWithdraw.active.title')).toBeTruthy()
    expect(getByTestId('withdraw-active-order')).toHaveTextContent(/@juan/)
    expect(queryByTestId('WithdrawEnterAmount')).toBeNull()

    fireEvent.press(getByTestId('withdraw-active-order/View'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow)
  })

  it('shows the empty state when there are no Pesos and no Dollars', async () => {
    enableGates([...OFFRAMP_GATES, StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP])
    const { getByTestId } = renderChooser(balances('0', '0'), checked)
    await flush()
    expect(getByTestId('withdraw-empty')).toBeTruthy()
    fireEvent.press(getByTestId('withdraw-empty/Deposit'))
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'onramp' })
  })

  it('waits for the balances instead of showing the empty state', async () => {
    enableGates(OFFRAMP_GATES)
    const { getByTestId, queryByTestId } = renderChooser(
      { tokens: { tokenBalances: {}, error: false } },
      checked
    )
    await flush()
    expect(getByTestId('withdraw-loading')).toBeTruthy()
    expect(queryByTestId('withdraw-empty')).toBeNull()
  })

  it('shows the options when the balances could not be loaded', async () => {
    enableGates(OFFRAMP_GATES)
    const { getByTestId, queryByTestId } = renderChooser(
      { tokens: { tokenBalances: {}, error: true } },
      checked
    )
    await flush()
    expect(queryByTestId('withdraw-empty')).toBeNull()
    expect(getByTestId('WithdrawEnterAmount')).toBeTruthy()
  })

  it('counts Dollars only while the dollars withdrawal is on', async () => {
    enableGates([...OFFRAMP_GATES, StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP])
    const withDollars = renderChooser(balances('0', '5'), checked)
    await flush()
    expect(withDollars.queryByTestId('withdraw-empty')).toBeNull()
    withDollars.unmount()

    enableGates(OFFRAMP_GATES)
    const gateOff = renderChooser(balances('0', '5'), checked)
    await flush()
    expect(gateOff.getByTestId('withdraw-empty')).toBeTruthy()
  })

  it('goes to the amount step once every check passed', async () => {
    enableGates(OFFRAMP_GATES)
    const { getByTestId, queryByTestId } = renderChooser(balances('100', '0'), checked)
    await flush()
    expect(queryByTestId('withdraw-loading')).toBeNull()
    expect(getByTestId('WithdrawEnterAmount')).toBeTruthy()
    expect(AppAnalytics.track).toHaveBeenCalledWith(FiatExchangeEvents.ramp_chooser_open, {
      direction: 'offramp',
    })
  })

  it('never names the payment providers', async () => {
    enableGates(OFFRAMP_GATES)
    const { queryByText } = renderChooser(balances('100', '0'), checked)
    await flush()
    expect(queryByText(/\b(Bridge|Mento|TuCOP Solutions)\b/)).toBeNull()
  })

  it('says there is nothing to withdraw to when both services are off', async () => {
    enableGates([])
    const { getByTestId, queryByTestId } = renderChooser(balances('100', '0'), checked)
    await flush()
    expect(getByTestId('withdraw-no-options')).toBeTruthy()
    expect(queryByTestId('WithdrawEnterAmount')).toBeNull()
    fireEvent.press(getByTestId('withdraw-no-options/Home'))
    expect(navigateHome).toHaveBeenCalled()
  })

  it('keeps the open P2P withdrawal reachable with both services off', async () => {
    enableGates([])
    const { getByTestId, queryByTestId } = renderChooser(balances('100', '0'), activeP2P, {
      bridgeramp: { withdraw: { status: 'awaiting_payout' } },
    } as any)
    await flush()
    expect(queryByTestId('withdraw-no-options')).toBeNull()
    expect(getByTestId('withdraw-active-direct')).toBeTruthy()
    fireEvent.press(getByTestId('withdraw-active-order/View'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOfframpFlow)
  })

  it('points to the open P2P withdrawal with only the P2P service off', async () => {
    enableGates([StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP])
    const { getByTestId } = renderChooser(balances('100', '0'), activeP2P)
    await flush()
    expect(getByTestId('WithdrawEnterAmount/ActiveP2P')).toBeTruthy()
  })

  it('points to a Rampa Externa withdrawal on its way with both services off', async () => {
    enableGates([])
    const { getByTestId } = renderChooser(balances('100', '0'), checked, {
      bridgeramp: { withdraw: { status: 'awaiting_payout' } },
    } as any)
    await flush()
    expect(getByTestId('withdraw-no-options')).toBeTruthy()
    fireEvent.press(getByTestId('withdraw-active-direct'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'offramp' })
  })

  it('points to a Rampa Externa withdrawal on its way without blocking a new one', async () => {
    enableGates(OFFRAMP_GATES)
    const { getByTestId } = renderChooser(balances('100', '0'), checked, {
      bridgeramp: { withdraw: { status: 'awaiting_payout' } },
    } as any)
    await flush()
    expect(getByTestId('WithdrawEnterAmount')).toBeTruthy()
    fireEvent.press(getByTestId('withdraw-active-direct'))
    await flush()
    expect(navigate).toHaveBeenCalledWith(Screens.BridgeRampFlow, { direction: 'offramp' })
  })
})
