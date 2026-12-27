import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { getNumberFormatSettings } from 'react-native-localize'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import EarnEnterAmount from 'src/earn/EarnEnterAmount'
import { usePrepareEnterAmountTransactionsCallback } from 'src/earn/hooks'
import { EarnTabType } from 'src/earn/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import {
  PreparedTransactionsNotEnoughBalanceForGas,
  PreparedTransactionsPossible,
} from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import {
  mockAaveArbUsdcTokenId,
  mockAccount,
  mockArbArbTokenId,
  mockArbEthTokenId,
  mockArbUsdcTokenId,
  mockEarnPositions,
  mockPositions,
  mockRewardsPositions,
  mockTokenBalances,
} from 'test/values'

jest.mock('src/earn/hooks')
jest.mock('react-native-localize')
jest.mock('src/statsig') // statsig isn't used directly but the hooksApiSelector uses it
jest
  .mocked(getFeatureGate)
  .mockImplementation((featureGateName) => featureGateName === StatsigFeatureGates.SHOW_POSITIONS)

const mockPreparedTransaction: PreparedTransactionsPossible = {
  type: 'possible' as const,
  transactions: [
    {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
      gas: BigInt(5e12),
      _baseFeePerGas: BigInt(1),
      maxFeePerGas: BigInt(1),
      maxPriorityFeePerGas: undefined,
    },
    {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
      gas: BigInt(1e12),
      _baseFeePerGas: BigInt(1),
      maxFeePerGas: BigInt(1),
      maxPriorityFeePerGas: undefined,
    },
  ],
  feeCurrency: {
    ...mockTokenBalances[mockArbEthTokenId],
    isNative: true,
    balance: new BigNumber(10),
    priceUsd: new BigNumber(1),
    lastKnownPriceUsd: new BigNumber(1),
  },
}

const mockPreparedTransactionNotEnough: PreparedTransactionsNotEnoughBalanceForGas = {
  type: 'not-enough-balance-for-gas' as const,
  feeCurrencies: [
    {
      ...mockTokenBalances[mockArbEthTokenId],
      isNative: true,
      balance: new BigNumber(0),
      priceUsd: new BigNumber(1500),
      lastKnownPriceUsd: new BigNumber(1500),
    },
  ],
}

const mockFeeCurrencies: TokenBalance[] = [
  {
    ...mockTokenBalances[mockArbEthTokenId],
    isNative: true,
    balance: new BigNumber(1),
    priceUsd: new BigNumber(1500),
    lastKnownPriceUsd: new BigNumber(1500),
  },
]

const store = createMockStore({
  tokens: {
    tokenBalances: {
      ...mockTokenBalances,
      mockArbUsdcTokenId: {
        ...mockTokenBalances[mockArbUsdcTokenId],
        balance: '10',
      },
      mockArbEthTokenId: {
        ...mockTokenBalances[mockArbEthTokenId],
        balance: '1',
      },
      mockArbArbTokenId: {
        ...mockTokenBalances[mockArbArbTokenId],
        minimumAppVersionToSwap: '1.0.0',
        balance: '1',
      },
      mockAaveArbUsdcTokenId: {
        ...mockTokenBalances[mockAaveArbUsdcTokenId],
        balance: '10',
      },
    },
  },
  positions: {
    positions: [...mockPositions, ...mockRewardsPositions],
  },
})

const params = {
  pool: mockEarnPositions[0],
}

const mockPoolWithHighPricePerShare = {
  ...mockEarnPositions[0],
  pricePerShare: ['2'],
  balance: '10',
}

const copmTokenId = networkConfig.copmTokenId

const pesosStoreWith = (balance: string) =>
  createMockStore({
    tokens: {
      tokenBalances: {
        ...mockTokenBalances,
        [copmTokenId]: {
          tokenId: copmTokenId,
          networkId: NetworkId['celo-mainnet'],
          address: copmTokenId.split(':')[1],
          symbol: 'COPm',
          name: 'Colombian Peso',
          decimals: 18,
          balance,
          priceUsd: '0.00025',
          priceFetchedAt: Date.now(),
          isFeeCurrency: true,
        },
      },
    },
    neeruConfig: {
      catalogue: {
        categories: [
          { id: 0, secs: '0', monthlyRatePercentage: 0.76, annualEffectivePercentage: 9.52 },
          { id: 1, secs: '7776000', monthlyRatePercentage: 1, annualEffectivePercentage: 12.68 },
        ],
      },
    },
  } as any)

const pesosStore = pesosStoreWith('948500')

// Same store with the term minimum the catalogue sends: 10,000 Pesos in base units.
const pesosStoreWithMin = (() => {
  const base = pesosStoreWith('948500').getState() as any
  return createMockStore({
    ...base,
    neeruConfig: {
      catalogue: {
        ...base.neeruConfig.catalogue,
        categories: base.neeruConfig.catalogue.categories.map((c: any) => ({
          ...c,
          minAmount: '10000000000000000000000',
        })),
        token: { address: copmTokenId.split(':')[1], decimals: 18, symbol: 'COPm' },
      },
    },
  } as any)
})()

const pesosPool = (category: number) => ({
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  positionId: `celo-mainnet:0x988af5977201a0e988f2c75ea952532f6beb5082:category-${category}`,
  address: '0x988af5977201a0e988f2c75ea952532f6beb5082',
  networkId: NetworkId['celo-mainnet'],
  dataProps: {
    ...mockEarnPositions[0].dataProps,
    depositTokenId: copmTokenId,
    withdrawTokenId: copmTokenId,
  },
})

const prepareReturn = (overrides: Record<string, unknown>) =>
  jest.mocked(usePrepareEnterAmountTransactionsCallback).mockReturnValue({
    prepareTransactionsResult: undefined,
    refreshPreparedTransactions: jest.fn(),
    clearPreparedTransactions: jest.fn(),
    prepareTransactionError: undefined,
    isPreparingTransactions: false,
    ...overrides,
  } as any)

function renderScreen(routeParams: Record<string, unknown>, mockStore = store) {
  return render(
    <Provider store={mockStore}>
      <MockedNavigator component={EarnEnterAmount} params={routeParams} />
    </Provider>
  )
}

function pressKeys(getByTestId: (id: string) => any, keys: string) {
  for (const key of keys) {
    fireEvent.press(getByTestId(`digit${key}`))
  }
}

describe('EarnEnterAmount', () => {
  const refreshPreparedTransactionsSpy = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    jest
      .mocked(getNumberFormatSettings)
      .mockReturnValue({ decimalSeparator: '.', groupingSeparator: ',' })
    store.clearActions()
    prepareReturn({ refreshPreparedTransactions: refreshPreparedTransactionsSpy })
  })

  describe('deposit in dollars', () => {
    const depositParams = { ...params, mode: 'deposit' }

    it('shows step 2 of 3, the question, the balance and the rate line', () => {
      const { getByTestId, getByText } = renderScreen(depositParams)

      expect(getByTestId('EarnEnterAmount/StepProgress')).toBeTruthy()
      expect(getByText('registrationSteps, {"step":2,"totalSteps":3}')).toBeTruthy()
      expect(getByText('earnFlow.amountStep.question')).toBeTruthy()
      expect(getByTestId('EarnEnterAmount/TokenSelect')).toHaveTextContent('Dólares')
      expect(getByTestId('EarnEnterAmount/TokenSelect')).toBeDisabled()
      expect(getByTestId('EarnEnterAmount/TokenBalance')).toHaveTextContent(
        'earnFlow.amountStep.available, {"amount":"US$10,00"}'
      )
      expect(getByTestId('EarnEnterAmount/LineInfo')).toHaveTextContent(
        /earnFlow.amountStep.termRate.*earnFlow.review.dollarsFlexible/
      )
      expect(getByTestId('EarnEnterAmount/AmountOptions')).toBeTruthy()
      expect(getByTestId('EarnEnterAmount/Continue')).toBeDisabled()
    })

    it('uses the step passed by the caller', () => {
      const { getByText } = renderScreen({ ...depositParams, step: { current: 1, total: 2 } })
      expect(getByText('registrationSteps, {"step":1,"totalSteps":2}')).toBeTruthy()
    })

    it('enters the amount with the keypad, with decimals for dollars', async () => {
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(getByTestId('digit1'))
      fireEvent.press(getByTestId('digit,'))
      fireEvent.press(getByTestId('digit5'))
      fireEvent.press(getByTestId('digit,'))
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('1,5')

      await waitFor(() => expect(refreshPreparedTransactionsSpy).toHaveBeenCalledTimes(1))
      expect(refreshPreparedTransactionsSpy).toHaveBeenCalledWith({
        amount: '1.5',
        token: {
          ...mockTokenBalances[mockArbUsdcTokenId],
          priceUsd: new BigNumber(1),
          lastKnownPriceUsd: new BigNumber(1),
          balance: new BigNumber(10),
        },
        walletAddress: mockAccount.toLowerCase(),
        pool: mockEarnPositions[0],
        hooksApiUrl: networkConfig.hooksApiUrl,
        feeCurrencies: mockFeeCurrencies,
        shortcutId: 'deposit',
        useMax: false,
      })

      fireEvent.press(getByTestId('Backspace'))
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('1,')
    })

    it('applies the max option and prepares with useMax', async () => {
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(within(getByTestId('EarnEnterAmount/AmountOptions')).getByText('maxSymbol'))
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('10')
      await waitFor(() =>
        expect(refreshPreparedTransactionsSpy).toHaveBeenCalledWith(
          expect.objectContaining({ amount: '10', useMax: true })
        )
      )
    })

    it('shows not enough balance with a use max action and does not prepare', async () => {
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(getByTestId('digit2'))
      fireEvent.press(getByTestId('digit0'))

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent('amountStep.notEnough')
      expect(getByTestId('EarnEnterAmount/Continue')).toBeDisabled()

      fireEvent.press(getByTestId('EarnEnterAmount/UseMax'))
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('10')
    })

    it('shows the yearly estimate and the fee, then opens the review', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: mockPreparedTransaction,
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(getByTestId('digit8'))

      await waitFor(() => expect(getByTestId('EarnEnterAmount/Continue')).not.toBeDisabled())
      expect(getByTestId('EarnEnterAmount/LineInfo')).toHaveTextContent(
        /earnFlow.amountStep.earnYear.*\+US\$/
      )
      expect(getByTestId('EarnEnterAmount/LineFee')).toHaveTextContent(/amountStep.networkFee/)

      fireEvent.press(getByTestId('EarnEnterAmount/Continue'))

      await waitFor(() => expect(AppAnalytics.track).toHaveBeenCalledTimes(1))
      expect(AppAnalytics.track).toHaveBeenCalledWith(EarnEvents.earn_enter_amount_continue_press, {
        amountEnteredIn: 'token',
        amountInUsd: '8.00',
        networkId: NetworkId['arbitrum-one'],
        depositTokenId: mockArbUsdcTokenId,
        providerId: mockEarnPositions[0].appId,
        poolId: mockEarnPositions[0].positionId,
        fromTokenId: mockArbUsdcTokenId,
        fromTokenAmount: '8',
        depositTokenAmount: '8',
        mode: 'deposit',
      })
      expect(navigate).toHaveBeenCalledWith(Screens.EarnConfirmationScreen, {
        pool: mockEarnPositions[0],
        mode: 'deposit',
        inputAmount: '8',
        inputTokenId: mockArbUsdcTokenId,
        useMax: false,
        step: { current: 3, total: 3 },
      })
    })

    it('passes the next step and the return target to the review', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: mockPreparedTransaction,
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen({
        ...depositParams,
        step: { current: 1, total: 2 },
        returnTo: 'detail',
      })
      fireEvent.press(getByTestId('digit8'))
      await waitFor(() => expect(getByTestId('EarnEnterAmount/Continue')).not.toBeDisabled())
      fireEvent.press(getByTestId('EarnEnterAmount/Continue'))
      expect(navigate).toHaveBeenCalledWith(
        Screens.EarnConfirmationScreen,
        expect.objectContaining({ step: { current: 2, total: 2 }, returnTo: 'detail' })
      )
    })

    it('shows the loading state while preparing', async () => {
      prepareReturn({ isPreparingTransactions: true })
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(getByTestId('digit8'))

      await waitFor(() =>
        expect(getByTestId('EarnEnterAmount/Continue')).toContainElement(
          getByTestId('Button/Loading')
        )
      )
      expect(getByTestId('EarnEnterAmount/Continue')).toBeDisabled()
    })

    it('says when the fee needs part of the amount and lowers it on use max', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: {
            type: 'need-decrease-spend-amount-for-gas',
            feeCurrency: mockPreparedTransaction.feeCurrency,
            maxGasFeeInDecimal: new BigNumber(0.5),
            estimatedGasFeeInDecimal: new BigNumber(0.4),
            decreasedSpendAmount: new BigNumber(9.5),
          },
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(getByTestId('digit1'))
      fireEvent.press(getByTestId('digit0'))

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent(
        'amountStep.feeShort, {"amount":"US$0,50"}'
      )
      expect(getByTestId('EarnEnterAmount/Continue')).toBeDisabled()
      fireEvent.press(getByTestId('EarnEnterAmount/UseMax'))
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('9,5')
    })

    it('lowers the amount on the first max tap when the fee comes out of it', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: {
            type: 'need-decrease-spend-amount-for-gas',
            feeCurrency: mockPreparedTransaction.feeCurrency,
            maxGasFeeInDecimal: new BigNumber(0.5),
            estimatedGasFeeInDecimal: new BigNumber(0.4),
            decreasedSpendAmount: new BigNumber(9.5),
          },
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(within(getByTestId('EarnEnterAmount/AmountOptions')).getByText('maxSymbol'))
      await waitFor(() =>
        expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('9,5')
      )
    })

    it('says when there is no balance for the network fee', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: mockPreparedTransactionNotEnough,
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen(depositParams)

      fireEvent.press(getByTestId('digit8'))

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent(
        'earnFlow.amountStep.noFeeBalance'
      )
      expect(getByTestId('EarnEnterAmount/Continue')).toBeDisabled()
    })
  })

  describe('deposit in Pesos', () => {
    it('shows the term rate, balance in COP$ and a keypad without decimals', () => {
      const { getByTestId, queryByTestId } = renderScreen(
        { pool: pesosPool(1), mode: 'deposit' },
        pesosStore
      )

      expect(getByTestId('EarnEnterAmount/TokenSelect')).toHaveTextContent('Pesos')
      expect(getByTestId('EarnEnterAmount/TokenBalance')).toHaveTextContent(
        /earnFlow.amountStep.available.*COP\$948[.,]500/
      )
      expect(getByTestId('EarnEnterAmount/LineInfo')).toHaveTextContent(
        /earnFlow.amountStep.termRate.*12[.,]68%/
      )
      expect(queryByTestId('digit,')).toBeNull()
      expect(queryByTestId('EarnEnterAmount/ExchangeAmount')).toBeNull()
    })

    it('rounds max down to whole pesos', () => {
      const { getByTestId } = renderScreen(
        { pool: pesosPool(1), mode: 'deposit' },
        pesosStoreWith('948500.75')
      )
      fireEvent.press(within(getByTestId('EarnEnterAmount/AmountOptions')).getByText('maxSymbol'))
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('948.500')
    })

    it('rounds 25% down to whole pesos', () => {
      const { getByTestId } = renderScreen({ pool: pesosPool(1), mode: 'deposit' }, pesosStore)
      fireEvent.press(
        within(getByTestId('EarnEnterAmount/AmountOptions')).getByText(
          'percentage, {"percentage":25}'
        )
      )
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('237.125')
    })

    it('shows the estimated earnings for a fixed term', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: mockPreparedTransaction,
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen({ pool: pesosPool(1), mode: 'deposit' }, pesosStore)

      pressKeys(getByTestId, '100000')

      await waitFor(() => expect(getByTestId('EarnEnterAmount/Continue')).not.toBeDisabled())
      expect(getByTestId('EarnEnterAmount/LineInfo')).toHaveTextContent(
        /earnFlow.amountStep.earnTerm.*\+COP\$/
      )
    })

    it('shows the 30 day estimate for Flexible', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: mockPreparedTransaction,
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen({ pool: pesosPool(0), mode: 'deposit' }, pesosStore)

      pressKeys(getByTestId, '50000')

      await waitFor(() => expect(getByTestId('EarnEnterAmount/Continue')).not.toBeDisabled())
      expect(getByTestId('EarnEnterAmount/LineInfo')).toHaveTextContent(
        /earnFlow.amountStep.earnFlex.*\+COP\$/
      )
    })

    it('offers other terms when this term is full', () => {
      prepareReturn({
        prepareTransactionError: new Error('fetch failed: 400 {"error":"CATEGORY_CAP_EXCEEDED"}'),
      })
      const { getByTestId } = renderScreen({ pool: pesosPool(1), mode: 'deposit' }, pesosStore)

      pressKeys(getByTestId, '5000')

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent(
        'neeruVaults.errors.categoryCapExceeded'
      )
      fireEvent.press(getByTestId('EarnEnterAmount/SeeOtherTerms'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnHome, {
        activeEarnTab: EarnTabType.AllPools,
      })
    })

    it('shows the minimum error without an action', () => {
      prepareReturn({
        prepareTransactionError: new Error('fetch failed: 400 {"error":"AMOUNT_BELOW_MIN"}'),
      })
      const { getByTestId, queryByTestId } = renderScreen(
        { pool: pesosPool(1), mode: 'deposit' },
        pesosStore
      )

      pressKeys(getByTestId, '5')

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent(
        'neeruVaults.errors.amountBelowMin'
      )
      expect(queryByTestId('EarnEnterAmount/SeeOtherTerms')).toBeNull()
    })

    it('shows the term minimum before an amount is typed', () => {
      const { getByTestId } = renderScreen(
        { pool: pesosPool(1), mode: 'deposit' },
        pesosStoreWithMin
      )

      expect(getByTestId('EarnEnterAmount/LineFee')).toHaveTextContent(
        /earnFlow.amountStep.minLine.*COP\$10[.,]000/
      )
    })

    it('blocks an amount under the minimum without asking the backend', () => {
      const { getByTestId } = renderScreen(
        { pool: pesosPool(1), mode: 'deposit' },
        pesosStoreWithMin
      )

      pressKeys(getByTestId, '5000')
      jest.runOnlyPendingTimers()

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent(
        /earnFlow.amountStep.belowMin.*COP\$10[.,]000/
      )
      expect(getByTestId('EarnEnterAmount/Continue')).toBeDisabled()
      expect(refreshPreparedTransactionsSpy).not.toHaveBeenCalled()
    })

    it('lets the minimum itself through', () => {
      const { getByTestId, queryByTestId } = renderScreen(
        { pool: pesosPool(1), mode: 'deposit' },
        pesosStoreWithMin
      )

      pressKeys(getByTestId, '10000')
      jest.runOnlyPendingTimers()

      expect(queryByTestId('EarnEnterAmount/LineError')).toBeNull()
      expect(refreshPreparedTransactionsSpy).toHaveBeenCalled()
    })

    it('names the minimum the backend sent when the catalogue had none', () => {
      prepareReturn({
        prepareTransactionError: new Error(
          'fetch failed: 400 {"error":"AMOUNT_BELOW_MIN","minAmount":"10000000000000000000000","decimals":18}'
        ),
      })
      const { getByTestId } = renderScreen({ pool: pesosPool(1), mode: 'deposit' }, pesosStore)

      pressKeys(getByTestId, '5')

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent(
        /earnFlow.amountStep.belowMin.*COP\$10[.,]000/
      )
    })

    it('falls back to the generic error for unknown failures', () => {
      prepareReturn({ prepareTransactionError: new Error('network down') })
      const { getByTestId } = renderScreen({ pool: pesosPool(1), mode: 'deposit' }, pesosStore)

      pressKeys(getByTestId, '5000')

      expect(getByTestId('EarnEnterAmount/LineError')).toHaveTextContent(
        'neeruVaults.errors.unknown'
      )
    })
  })

  describe('swap-deposit', () => {
    const swapDepositParams = { ...params, mode: 'swap-deposit' }

    it('lets the user pick one of the swappable tokens', () => {
      const { getByTestId, getAllByTestId } = renderScreen(swapDepositParams)

      expect(getByTestId('EarnEnterAmount/TokenSelect')).toHaveTextContent('ETH')
      expect(getByTestId('EarnEnterAmount/TokenSelect')).toBeEnabled()
      expect(getAllByTestId('TokenBalanceItem')).toHaveLength(2)
      expect(getByTestId('TokenBottomSheet')).not.toHaveTextContent('USDC')
    })
  })

  describe('withdraw', () => {
    const withdrawParams = { ...params, mode: 'withdraw' }

    it('shows the invested amount and applies max from the pool balance', () => {
      const { getByTestId, getByText } = renderScreen(withdrawParams)

      expect(getByText('earnFlow.enterAmount.titleWithdraw')).toBeTruthy()
      expect(getByTestId('EarnEnterAmount/TokenBalance')).toHaveTextContent(
        'earnFlow.amountStep.invested, {"amount":"US$11,00"}'
      )
      fireEvent.press(within(getByTestId('EarnEnterAmount/AmountOptions')).getByText('maxSymbol'))
      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('11')
    })

    it('prepares in shares and opens the review screen', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: mockPreparedTransaction,
          swapTransaction: undefined,
        },
        refreshPreparedTransactions: refreshPreparedTransactionsSpy,
      })
      const { getByTestId } = renderScreen({
        pool: mockPoolWithHighPricePerShare,
        mode: 'withdraw',
      })

      fireEvent.press(getByTestId('digit8'))

      await waitFor(() =>
        expect(refreshPreparedTransactionsSpy).toHaveBeenCalledWith(
          expect.objectContaining({ amount: '4', shortcutId: 'withdraw' })
        )
      )
      await waitFor(() => expect(getByTestId('EarnEnterAmount/Continue')).not.toBeDisabled())
      fireEvent.press(getByTestId('EarnEnterAmount/Continue'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnConfirmationScreen, {
        pool: mockPoolWithHighPricePerShare,
        mode: 'withdraw',
        inputAmount: '8',
        useMax: false,
        step: { current: 3, total: 3 },
      })
    })

    it('shows the earnings that come with the withdrawal', async () => {
      prepareReturn({
        prepareTransactionsResult: {
          prepareTransactionsResult: mockPreparedTransaction,
          swapTransaction: undefined,
        },
      })
      const { getByTestId } = renderScreen({
        pool: {
          ...mockEarnPositions[0],
          dataProps: { ...mockEarnPositions[0].dataProps, withdrawalIncludesClaim: true },
        },
        mode: 'withdraw',
      })

      fireEvent.press(getByTestId('digit5'))

      await waitFor(() => expect(getByTestId('EarnEnterAmount/Continue')).not.toBeDisabled())
      expect(getByTestId('EarnEnterAmount/LineInfo')).toHaveTextContent(
        /earnFlow.amountStep.withEarnings.*\+US\$/
      )
    })
  })

  describe.each([
    { decimal: '.', group: ',' },
    { decimal: ',', group: '.' },
  ])('with the phone decimal separator "$decimal"', ({ decimal, group }) => {
    it('uses the Colombian comma and keeps the amount in processing format', async () => {
      jest
        .mocked(getNumberFormatSettings)
        .mockReturnValue({ decimalSeparator: decimal, groupingSeparator: group })
      const { getByTestId } = renderScreen({ ...params, mode: 'deposit' })

      fireEvent.press(getByTestId('digit1'))
      fireEvent.press(getByTestId('digit,'))
      fireEvent.press(getByTestId('digit2'))

      expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe('1,2')
      await waitFor(() =>
        expect(refreshPreparedTransactionsSpy).toHaveBeenCalledWith(
          expect.objectContaining({ amount: '1.2' })
        )
      )
    })
  })
})

describe.each([
  ['en-US', { decimalSeparator: '.', groupingSeparator: ',' }],
  ['es-CO', { decimalSeparator: ',', groupingSeparator: '.' }],
])('EarnEnterAmount keypad with the phone in %s', (_locale, phone) => {
  const refreshSpy = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getNumberFormatSettings).mockReturnValue(phone)
    prepareReturn({ refreshPreparedTransactions: refreshSpy })
  })

  it.each([
    ['1000', '1.000'],
    ['50000', '50.000'],
  ])('%s Pesos reach the prepare call unchanged', async (keys, shown) => {
    const { getByTestId } = renderScreen({ pool: pesosPool(1), mode: 'deposit' }, pesosStore)
    for (const key of keys) fireEvent.press(getByTestId(`digit${key}`))
    expect(getByTestId('EarnEnterAmount/TokenAmountInput').props.value).toBe(shown)
    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
    expect(refreshSpy).toHaveBeenLastCalledWith(expect.objectContaining({ amount: keys }))
  })
})
