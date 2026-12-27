import { fireEvent, render, waitFor } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import EarnDepositReview, { EarnDepositReviewParams } from 'src/earn/EarnDepositReview'
import { usePrepareEnterAmountTransactionsCallback } from 'src/earn/hooks'
import useBackHandler from 'src/utils/useBackHandler'
import { depositCancel, depositStart } from 'src/earn/slice'
import { EarnTabType } from 'src/earn/types'
import { navigate, navigateClearingStack, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { NetworkId } from 'src/transactions/types'
import {
  PreparedTransactionsNotEnoughBalanceForGas,
  PreparedTransactionsPossible,
} from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import {
  mockArbEthTokenId,
  mockArbUsdcTokenId,
  mockEarnPositions,
  mockTokenBalances,
} from 'test/values'

jest.mock('src/earn/hooks')
jest.mock('src/utils/useBackHandler')
jest.mock('src/statsig')
jest
  .mocked(getFeatureGate)
  .mockImplementation((featureGateName) => featureGateName === StatsigFeatureGates.SHOW_POSITIONS)

const copmTokenId = networkConfig.copmTokenId

const possible = (feeCurrency: Record<string, unknown>): PreparedTransactionsPossible =>
  ({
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
    ],
    feeCurrency,
  }) as any

const ethFee = {
  ...mockTokenBalances[mockArbEthTokenId],
  isNative: true,
  balance: new BigNumber(10),
  priceUsd: new BigNumber(1),
  lastKnownPriceUsd: new BigNumber(1),
}

const copmToken = {
  tokenId: copmTokenId,
  networkId: NetworkId['celo-mainnet'],
  address: copmTokenId.split(':')[1],
  symbol: 'COPm',
  name: 'Colombian Peso',
  decimals: 18,
  balance: '948500',
  priceUsd: '0.00025',
  priceFetchedAt: Date.now(),
  isFeeCurrency: true,
}

const copmFee = {
  ...copmToken,
  isNative: true,
  balance: new BigNumber(948500),
  priceUsd: new BigNumber(0.00025),
  lastKnownPriceUsd: new BigNumber(0.00025),
}

const notEnough: PreparedTransactionsNotEnoughBalanceForGas = {
  type: 'not-enough-balance-for-gas' as const,
  feeCurrencies: [{ ...ethFee, balance: new BigNumber(0) }] as any,
}

const TERMS = { penaltyBps: 2000, freeWindowSecs: 604800 }

const storeWith = (depositStatus: string, withTerms = true) =>
  createMockStore({
    tokens: { tokenBalances: { ...mockTokenBalances, [copmTokenId]: copmToken } },
    neeruConfig: {
      catalogue: {
        categories: [
          { id: 0, secs: '0', monthlyRatePercentage: 0.76, annualEffectivePercentage: 9.52 },
          {
            id: 1,
            secs: '7776000',
            monthlyRatePercentage: 1,
            annualEffectivePercentage: 12.68,
            ...(withTerms ? TERMS : {}),
          },
        ],
      },
    },
    earn: { depositStatus },
  } as any)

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
    termsUrl: undefined,
  },
})

const pesosParams = (category: number): EarnDepositReviewParams => ({
  pool: pesosPool(category),
  mode: 'deposit',
  inputAmount: '100000',
  inputTokenId: copmTokenId,
  useMax: false,
})

const dollarParams: EarnDepositReviewParams = {
  pool: mockEarnPositions[0],
  mode: 'deposit',
  inputAmount: '20',
  inputTokenId: mockArbUsdcTokenId,
  useMax: false,
}

const mockRefresh = jest.fn()
const mockClear = jest.fn()
const prepareReturn = (overrides: Record<string, unknown>) =>
  jest.mocked(usePrepareEnterAmountTransactionsCallback).mockReturnValue({
    prepareTransactionsResult: undefined,
    refreshPreparedTransactions: mockRefresh,
    clearPreparedTransactions: mockClear,
    prepareTransactionError: undefined,
    isPreparingTransactions: false,
    ...overrides,
  } as any)

const mockNavigation = { setOptions: jest.fn(), goBack: jest.fn(), popTo: jest.fn() }

// One component for every render, so a rerender with a new store keeps the
// mounted screen (and its state) instead of mounting a new one.
let currentParams: EarnDepositReviewParams
const ReviewScreen = () => (
  <EarnDepositReview params={currentParams} navigation={mockNavigation as any} />
)

function tree(params: EarnDepositReviewParams, store: ReturnType<typeof storeWith>) {
  currentParams = params
  return (
    <Provider store={store}>
      <MockedNavigator component={ReviewScreen} />
    </Provider>
  )
}

describe('EarnDepositReview', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    prepareReturn({})
  })

  it('re-prepares on mount and clears an earlier deposit result', () => {
    const store = storeWith('success')
    render(tree(pesosParams(1), store))
    expect(store.getActions()).toContainEqual(depositCancel())
    expect(mockRefresh).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '100000', shortcutId: 'deposit', useMax: false })
    )
  })

  it('shows no invented figure when the catalogue has no terms', () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
    const { getByTestId } = render(tree(pesosParams(1), storeWith('idle', false)))

    expect(getByTestId('EarnDepositReview/FreeWithdraw/value')).toHaveTextContent(
      /earnFlow.review.freeWithdrawValueNoDays/
    )
    expect(getByTestId('EarnDepositReview/FreeWithdraw/value')).not.toHaveTextContent(/"days"/)
    expect(getByTestId('EarnDepositReview/EarlyCost/value')).toHaveTextContent(
      'earnFlow.review.hasPenalty'
    )
  })

  it('shows the fixed term review with the fee in COP$', () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
    const { getByTestId, getByText, queryByTestId } = render(
      tree(pesosParams(1), storeWith('idle'))
    )

    expect(getByText('registrationSteps, {"step":3,"totalSteps":3}')).toBeTruthy()
    expect(getByText('earnFlow.review.titleInvest')).toBeTruthy()
    expect(getByTestId('EarnDepositReview/Invest/value')).toHaveTextContent('COP$100.000')
    expect(getByTestId('EarnDepositReview/GetApprox/value')).toHaveTextContent(
      /COP\$10[0-9]\.[0-9]{3}/
    )
    expect(getByTestId('EarnDepositReview/FreeWithdraw/value')).toHaveTextContent(
      /earnFlow.review.freeWithdrawValue.*"start":.*"end":/
    )
    expect(getByTestId('EarnDepositReview/EarlyCost/value')).toHaveTextContent(
      /earnFlow.review.penaltyPercent.*"percentage":"20"/
    )
    expect(queryByTestId('EarnDepositReview/Rate')).toBeNull()
    expect(getByTestId('EarnDepositReview/Subtitle')).toHaveTextContent(
      /earnFlow.review.subtitleProvider.*"provider":"Neeru Finance"/
    )
    expect(getByTestId('EarnDepositReview/AcceptConditions')).toBeTruthy()
    expect(getByTestId('EarnDepositReview/Fee/value')).toHaveTextContent(
      /reviewStep.feeApprox.*COP\$/
    )
    expect(getByTestId('EarnDepositReview/Invest/CTA')).toHaveTextContent(
      /earnFlow.review.ctaInvest.*COP\$100\.000/
    )
    expect(getByTestId('EarnDepositReview/Invest/CTA')).not.toBeDisabled()
  })

  it('shows the Flexible rows', () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
    const { getByText, queryByTestId, queryByText } = render(
      tree(pesosParams(0), storeWith('idle'))
    )
    expect(getByText('earnFlow.review.withdraws')).toBeTruthy()
    expect(queryByTestId('EarnDepositReview/Rate')).toBeNull()
    expect(queryByText(/in24h|startsEarning/)).toBeNull()
    expect(queryByTestId('EarnDepositReview/FreeWithdraw')).toBeNull()
  })

  it('keeps cancel as a text link on short phones', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
    const { getByTestId } = render(tree(pesosParams(1), storeWith('idle')))
    expect(getByTestId('EarnDepositReview/Cancel')).toHaveTextContent('cancel')
    expect(getByTestId('EarnDepositReview/Fee')).toBeTruthy()
    expect(getByTestId('EarnDepositReview/Invest/CTA')).toBeTruthy()
    dimensions.mockRestore()
  })

  it('opens the provider conditions inside the app from the line over the button', () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
    const { getByTestId, queryByTestId } = render(tree(pesosParams(1), storeWith('idle')))
    expect(queryByTestId('EarnDepositReview/Terms')).toBeNull()
    fireEvent.press(getByTestId('EarnDepositReview/ProviderTerms'))
    expect(navigate).toHaveBeenCalledWith(Screens.WebViewScreen, {
      uri: 'https://neerufinance.xyz/terms',
    })
  })

  it('shows the dollars rows with the fee in US$ when there is no Pesos price', () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(ethFee) } })
    const store = createMockStore({})
    const { getByTestId, getByText } = render(tree(dollarParams, store as any))
    expect(getByTestId('EarnDepositReview/Invest/value')).toHaveTextContent(/US\$/)
    expect(getByText('earnFlow.review.dollarsFlexible')).toBeTruthy()
    expect(getByText('earnFlow.review.changesDaily')).toBeTruthy()
    expect(getByTestId('EarnDepositReview/Fee/value')).toHaveTextContent(/US\$/)
  })

  it('shows the exchange rows for dollars into a Pesos term', () => {
    prepareReturn({
      prepareTransactionsResult: {
        prepareTransactionsResult: possible(copmFee),
        swapTransaction: { price: '4130', appFeePercentageIncludedInPrice: undefined },
      },
    })
    const { getByTestId } = render(
      tree(
        {
          ...pesosParams(1),
          mode: 'swap-deposit',
          inputAmount: '25',
          inputTokenId: mockArbUsdcTokenId,
        },
        storeWith('idle')
      )
    )
    expect(getByTestId('EarnDepositReview/Swap/value')).toHaveTextContent(/US\$/)
    expect(getByTestId('EarnDepositReview/Price/value')).toHaveTextContent(/COP\$4\.130/)
    expect(getByTestId('EarnDepositReview/Invest/value')).toHaveTextContent('COP$103.250')
  })

  it('dispatches the deposit with the prepared transactions', () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
    const store = storeWith('idle')
    const { getByTestId } = render(tree(pesosParams(1), store))
    fireEvent.press(getByTestId('EarnDepositReview/Invest/CTA'))
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({
        type: depositStart.type,
        payload: expect.objectContaining({
          amount: '100000',
          mode: 'deposit',
          fromTokenId: copmTokenId,
          fromTokenAmount: '100000',
        }),
      })
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarnEvents.earn_deposit_complete,
      expect.objectContaining({ mode: 'deposit' })
    )
  })

  it('goes back on cancel', () => {
    const { getByTestId } = render(tree(pesosParams(1), storeWith('idle')))
    fireEvent.press(getByTestId('EarnDepositReview/Cancel'))
    expect(mockNavigation.goBack).toHaveBeenCalled()
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarnEvents.earn_deposit_cancel,
      expect.objectContaining({ mode: 'deposit' })
    )
  })

  it('opens the fee detail with estimated and maximum fee', async () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
    const { getByTestId } = render(tree(pesosParams(1), storeWith('idle')))
    fireEvent.press(getByTestId('EarnDepositReview/Fee/press'))
    await waitFor(() => expect(getByTestId('EarnDepositReview/FeeSheet/Max')).toBeTruthy())
    expect(getByTestId('EarnDepositReview/FeeSheet/Estimated')).toBeTruthy()
  })

  it('shows the prepare error and keeps the CTA disabled', () => {
    prepareReturn({ prepareTransactionError: new Error('boom') })
    const { getByTestId } = render(tree(pesosParams(1), storeWith('idle')))
    expect(getByTestId('EarnDepositReview/PrepareError')).toHaveTextContent(
      'neeruVaults.errors.unknown'
    )
    expect(getByTestId('EarnDepositReview/Invest/CTA')).toBeDisabled()
  })

  it('says when there is no balance for the network fee', () => {
    prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: notEnough } })
    const { getByTestId } = render(tree(pesosParams(1), storeWith('idle')))
    expect(getByTestId('EarnDepositReview/NoFeeBalance')).toBeTruthy()
    expect(getByTestId('EarnDepositReview/Invest/CTA')).toBeDisabled()
  })

  describe('result in place', () => {
    function submitThen(status: string, params = pesosParams(1)) {
      prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
      const utils = render(tree(params, storeWith('idle')))
      fireEvent.press(utils.getByTestId('EarnDepositReview/Invest/CTA'))
      utils.rerender(tree(params, storeWith(status)))
      return utils
    }

    it('does not show an earlier result before this screen submits', () => {
      const { queryByTestId } = render(tree(pesosParams(1), storeWith('success')))
      expect(queryByTestId('EarnDepositReview/Success')).toBeNull()
    })

    it('shows progress and blocks the back gesture', () => {
      const { getByTestId } = submitThen('loading')
      expect(getByTestId('EarnDepositReview/Loading')).toBeTruthy()
      expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({
        headerShown: false,
        gestureEnabled: false,
      })
    })

    it('shows success and goes to the investments tab', () => {
      const { getByTestId } = submitThen('success')
      expect(getByTestId('EarnDepositReview/Success')).toHaveTextContent(
        /earnFlow.result.investedTermBody/
      )
      fireEvent.press(getByTestId('EarnDepositReview/Done'))
      expect(popToScreen).toHaveBeenCalledWith(Screens.EarnHome)
      expect(navigate).toHaveBeenCalledWith(Screens.EarnHome, {
        activeEarnTab: EarnTabType.MyPools,
      })
      fireEvent.press(getByTestId('EarnDepositReview/ViewActivity'))
      expect(navigateClearingStack).toHaveBeenCalledWith(Screens.TabNavigator, {
        initialScreen: Screens.TabActivity,
      })
    })

    const pressAndroidBack = () => {
      const calls = jest.mocked(useBackHandler).mock.calls
      return calls[calls.length - 1][0]()
    }

    it('ignores Android back while the deposit is sending', () => {
      submitThen('loading')
      expect(pressAndroidBack()).toBe(true)
      expect(navigate).not.toHaveBeenCalled()
      expect(popToScreen).not.toHaveBeenCalled()
    })

    it.each(['success', 'pending'] as const)(
      'Android back after %s goes to the investments, not the review',
      (status) => {
        submitThen(status)
        expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({
          headerShown: false,
          gestureEnabled: false,
        })
        expect(pressAndroidBack()).toBe(true)
        expect(popToScreen).toHaveBeenCalledWith(Screens.EarnHome)
        expect(navigate).toHaveBeenCalledWith(Screens.EarnHome, {
          activeEarnTab: EarnTabType.MyPools,
        })
      }
    )

    it('lets Android back leave after a failure', () => {
      submitThen('error')
      expect(pressAndroidBack()).toBe(false)
    })

    it('goes back to the term detail when the flow started there', () => {
      const params = { ...pesosParams(0), returnTo: 'detail' as const }
      const { getByTestId } = submitThen('success', params)
      fireEvent.press(getByTestId('EarnDepositReview/Done'))
      expect(mockNavigation.popTo).toHaveBeenCalledWith(Screens.NeeruVaultDetail, {
        pool: params.pool,
      })
    })

    it('offers retry on failure, which prepares again', () => {
      const { getByTestId } = submitThen('error')
      expect(getByTestId('EarnDepositReview/Error')).toHaveTextContent(
        /earnFlow.result.investFailBody.*COP\$100\.000/
      )
      mockRefresh.mockClear()
      fireEvent.press(getByTestId('EarnDepositReview/Retry'))
      expect(mockRefresh).toHaveBeenCalledTimes(1)
    })

    it('retry sends only a freshly prepared deposit', () => {
      const { getByTestId, rerender } = submitThen('error')
      // Like the real hook: clearing drops the old result, then it prepares.
      mockClear.mockImplementationOnce(() => prepareReturn({ isPreparingTransactions: true }))
      fireEvent.press(getByTestId('EarnDepositReview/Retry'))
      expect(mockClear).toHaveBeenCalled()

      // Preparing, then no result yet: nothing is sent from the old result.
      const waiting = storeWith('idle')
      rerender(tree(pesosParams(1), waiting))
      prepareReturn({})
      rerender(tree(pesosParams(1), waiting))
      expect(waiting.getActions().map((a) => a.type)).not.toContain(depositStart.type)

      prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
      const fresh = storeWith('idle')
      rerender(tree(pesosParams(1), fresh))
      expect(fresh.getActions().map((a) => a.type)).toContain(depositStart.type)
    })

    it('does not send while another deposit is running', () => {
      prepareReturn({ prepareTransactionsResult: { prepareTransactionsResult: possible(copmFee) } })
      const { getByTestId } = render(tree(pesosParams(1), storeWith('loading')))
      expect(getByTestId('EarnDepositReview/Invest/CTA')).toBeDisabled()
    })

    it('does not offer retry when the outcome is unknown', () => {
      const { getByTestId, queryByTestId } = submitThen('pending')
      expect(getByTestId('EarnDepositReview/Pending')).toBeTruthy()
      expect(queryByTestId('EarnDepositReview/Retry')).toBeNull()
      expect(getByTestId('EarnDepositReview/Done')).toBeTruthy()
    })
  })
})
