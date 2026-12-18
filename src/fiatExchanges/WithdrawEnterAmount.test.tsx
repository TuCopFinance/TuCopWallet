import { act, fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import WithdrawEnterAmount from 'src/fiatExchanges/WithdrawEnterAmount'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { usePrepareSendTransactions } from 'src/send/usePrepareSendTransactions'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { NetworkId } from 'src/transactions/types'
import { useClientLimitsState } from 'src/tucopramp/clientLimits'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'
import { mockAccount } from 'test/values'

jest.mock('src/statsig')
jest.mock('src/send/usePrepareSendTransactions')
jest.mock('src/tucopramp/clientLimits', () => ({
  ...jest.requireActual('src/tucopramp/clientLimits'),
  useClientLimitsState: jest.fn(),
}))
jest.mock('src/viem/prepareTransactions', () => ({
  ...jest.requireActual('src/viem/prepareTransactions'),
  getFeeCurrencyAndAmounts: jest.fn(() => ({})),
}))

const refresh = jest.fn(() => Promise.resolve())
const clear = jest.fn()

function setPrepared(result: any) {
  jest.mocked(usePrepareSendTransactions).mockReturnValue({
    prepareTransactionsResult: result,
    refreshPreparedTransactions: refresh,
    clearPreparedTransactions: clear,
    prepareTransactionError: undefined,
    prepareTransactionLoading: false,
  } as any)
}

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

function renderScreen(copm = '200000', usdc = '100') {
  const store = createMockStore({
    web3: { account: mockAccount },
    tokens: {
      tokenBalances: {
        [networkConfig.copmTokenId]: token(networkConfig.copmTokenId, 'COPm', 18, copm),
        [networkConfig.usdcTokenId]: token(networkConfig.usdcTokenId, 'USDC', 6, usdc),
      },
    },
  })
  return render(
    <Provider store={store}>
      <WithdrawEnterAmount />
    </Provider>
  )
}

const p2pLimits = {
  level: 1,
  level_name: 'nuevo',
  manual: false,
  blocked: false,
  next_level: null,
  services: {
    p2p_offramp: {
      currency: 'COP',
      available: true,
      min_per_operation: '100000',
      max_per_operation: '2000000',
      day: null,
      month: null,
      open_operations: null,
    },
  },
}

describe('WithdrawEnterAmount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) =>
        [
          StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
          StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
        ].includes(gate)
      )
    jest
      .mocked(useClientLimitsState)
      .mockImplementation((half) =>
        half === 'p2p'
          ? ({ status: 'loaded', limits: p2pLimits } as any)
          : ({ status: 'loaded', limits: null } as any)
      )
    setPrepared(undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('continues with the amount once the fee is known', async () => {
    setPrepared({ type: 'possible', transactions: [], feeCurrency: {} })
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '150000')
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(refresh).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: new BigNumber(150000),
        recipientAddress: mockAccount.toLowerCase(),
      })
    )
    fireEvent.press(getByTestId('WithdrawEnterAmount/Continue'))
    expect(navigate).toHaveBeenCalledWith(Screens.WithdrawDestination, {
      draft: { currency: 'pesos', amount: '150000' },
    })
  })

  it('blocks an amount above the balance and offers the maximum', () => {
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '300000')
    expect(getByTestId('WithdrawEnterAmount/Error')).toHaveTextContent(
      /rampWithdraw\.amount\.notEnough/
    )
    expect(getByTestId('WithdrawEnterAmount/Continue')).toBeDisabled()
    expect(refresh).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('WithdrawEnterAmount/UseMax'))
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('200000')
  })

  it('shows the lowest minimum of the services for the currency', () => {
    setPrepared({ type: 'possible', transactions: [], feeCurrency: {} })
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '5000')
    expect(getByTestId('WithdrawEnterAmount/Error')).toHaveTextContent(/rampCommon\.minIs/)
    expect(getByTestId('WithdrawEnterAmount/Continue')).toBeDisabled()
    fireEvent.press(getByTestId('WithdrawEnterAmount/UseLimit'))
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('100000')
  })

  it('offers the amount that leaves room for the network fee', () => {
    setPrepared({
      type: 'need-decrease-spend-amount-for-gas',
      decreasedSpendAmount: new BigNumber(199000),
      feeCurrency: {},
      maxGasFeeInDecimal: new BigNumber(1000),
      estimatedGasFeeInDecimal: new BigNumber(1000),
    })
    const { getByTestId } = renderScreen()
    fireEvent.changeText(getByTestId('WithdrawEnterAmount/Input'), '200000')
    expect(getByTestId('WithdrawEnterAmount/Error')).toHaveTextContent(
      'tucopramp.balanceErrors.needDecreaseForGas'
    )
    fireEvent.press(getByTestId('WithdrawEnterAmount/UseMax'))
    expect(getByTestId('WithdrawEnterAmount/Input').props.value).toBe('199000')
  })

  it('does not offer dollars when the dollar withdrawal is off', () => {
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('WithdrawEnterAmount/Currency')).toBeDisabled()
    expect(queryByTestId('WithdrawEnterAmount/CurrencySheet/dollars')).toBeNull()
  })
})
