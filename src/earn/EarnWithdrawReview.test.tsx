import { fireEvent, render, waitFor } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import EarnWithdrawReview, { EarnWithdrawReviewParams } from 'src/earn/EarnWithdrawReview'
import {
  prepareClaimTransactions,
  prepareWithdrawAndClaimTransactions,
  prepareWithdrawTransactions,
} from 'src/earn/prepareTransactions'
import { withdrawCancel, withdrawStart } from 'src/earn/slice'
import { EarnTabType } from 'src/earn/types'
import { navigate, navigateClearingStack, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { NetworkId } from 'src/transactions/types'
import useBackHandler from 'src/utils/useBackHandler'
import { PreparedTransactionsPossible } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import {
  mockAaveArbUsdcAddress,
  mockAaveArbUsdcTokenId,
  mockArbEthTokenId,
  mockEarnPositions,
  mockPositions,
  mockRewardsPositions,
  mockTokenBalances,
} from 'test/values'

jest.mock('src/statsig')
jest.mock('src/earn/prepareTransactions')
jest.mock('src/utils/useBackHandler')

const possible: PreparedTransactionsPossible = {
  type: 'possible' as const,
  transactions: [
    {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
      gas: BigInt(5e16),
      _baseFeePerGas: BigInt(1),
      maxFeePerGas: BigInt(1),
      maxPriorityFeePerGas: undefined,
    },
  ],
  feeCurrency: {
    ...mockTokenBalances[mockArbEthTokenId],
    balance: new BigNumber(10),
    priceUsd: new BigNumber(1),
    lastKnownPriceUsd: new BigNumber(1),
  },
}

const storeWith = (withdrawStatus: string, withRewards = true) =>
  createMockStore({
    tokens: {
      tokenBalances: {
        ...mockTokenBalances,
        [mockAaveArbUsdcTokenId]: {
          networkId: NetworkId['arbitrum-one'],
          address: mockAaveArbUsdcAddress,
          tokenId: mockAaveArbUsdcTokenId,
          symbol: 'aArbSepUSDC',
          priceUsd: '1',
          balance: '10.75',
          priceFetchedAt: Date.now(),
        },
      },
    },
    positions: {
      positions: withRewards ? [...mockPositions, ...mockRewardsPositions] : mockPositions,
    },
    earn: { withdrawStatus },
  } as any)

const pool = { ...mockEarnPositions[0], balance: '10.75' }
const mockNavigation = { setOptions: jest.fn(), goBack: jest.fn() }

let currentParams: EarnWithdrawReviewParams
const ReviewScreen = () => (
  <EarnWithdrawReview params={currentParams} navigation={mockNavigation as any} />
)

function tree(params: EarnWithdrawReviewParams, store: ReturnType<typeof storeWith>) {
  currentParams = params
  return (
    <Provider store={store}>
      <MockedNavigator component={ReviewScreen} />
    </Provider>
  )
}

const exitParams: EarnWithdrawReviewParams = { pool, mode: 'exit', useMax: true }
const partParams: EarnWithdrawReviewParams = {
  pool,
  mode: 'withdraw',
  inputAmount: '5',
  useMax: false,
  step: { current: 3, total: 3 },
}
const claimParams: EarnWithdrawReviewParams = { pool, mode: 'claim-rewards', useMax: true }

const pressAndroidBack = () => {
  const calls = jest.mocked(useBackHandler).mock.calls
  return calls[calls.length - 1][0]()
}

describe('EarnWithdrawReview', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(prepareWithdrawAndClaimTransactions).mockResolvedValue(possible)
    jest.mocked(prepareWithdrawTransactions).mockResolvedValue(possible)
    jest.mocked(prepareClaimTransactions).mockResolvedValue(possible)
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_POSITIONS)
  })

  it('withdrawing all shows what leaves, the earnings and what arrives, no remaining', async () => {
    const { getByTestId, queryByTestId } = render(tree(exitParams, storeWith('idle')))
    expect(getByTestId('EarnWithdrawReview/Withdraw')).toBeTruthy()
    expect(getByTestId('EarnWithdrawReview/Earnings')).toBeTruthy()
    expect(getByTestId('EarnWithdrawReview/Receive')).toBeTruthy()
    expect(queryByTestId('EarnWithdrawReview/Remaining')).toBeNull()
    await waitFor(() => expect(getByTestId('EarnWithdrawReview/CTA')).toBeEnabled())
    expect(getByTestId('EarnWithdrawReview/Fee')).toBeTruthy()
    expect(prepareWithdrawAndClaimTransactions).toHaveBeenCalled()
  })

  it('a part shows the step and what stays invested', async () => {
    const { getByTestId } = render(tree(partParams, storeWith('idle')))
    expect(getByTestId('EarnWithdrawReview/StepProgress')).toBeTruthy()
    expect(getByTestId('EarnWithdrawReview/Remaining')).toBeTruthy()
    await waitFor(() => expect(getByTestId('EarnWithdrawReview/CTA')).toBeEnabled())
  })

  it('collecting earnings shows no withdrawn amount', async () => {
    const { getByTestId, queryByTestId } = render(tree(claimParams, storeWith('idle')))
    expect(queryByTestId('EarnWithdrawReview/Withdraw')).toBeNull()
    expect(getByTestId('EarnWithdrawReview/Earnings')).toBeTruthy()
    await waitFor(() => expect(getByTestId('EarnWithdrawReview/CTA')).toBeEnabled())
    expect(prepareClaimTransactions).toHaveBeenCalled()
  })

  it('shows a retryable error when preparing fails and keeps the CTA disabled', async () => {
    jest.mocked(prepareWithdrawAndClaimTransactions).mockRejectedValueOnce(new Error('boom'))
    const { getByTestId } = render(tree(exitParams, storeWith('idle')))
    await waitFor(() => expect(getByTestId('EarnWithdrawReview/PrepareError')).toBeTruthy())
    expect(getByTestId('EarnWithdrawReview/CTA')).toBeDisabled()
  })

  it('shows the fee blocker when there is no balance for the network fee', async () => {
    jest.mocked(prepareWithdrawAndClaimTransactions).mockResolvedValue({
      type: 'not-enough-balance-for-gas',
      feeCurrencies: [{ ...mockTokenBalances[mockArbEthTokenId], balance: new BigNumber(0) }],
    } as any)
    const { getByTestId } = render(tree(exitParams, storeWith('idle')))
    await waitFor(() => expect(getByTestId('EarnWithdrawReview/NoFeeBalance')).toBeTruthy())
    expect(getByTestId('EarnWithdrawReview/CTA')).toBeDisabled()
  })

  it('does not submit while another withdrawal is running', async () => {
    const { getByTestId } = render(tree(exitParams, storeWith('loading')))
    await waitFor(() => expect(prepareWithdrawAndClaimTransactions).toHaveBeenCalled())
    expect(getByTestId('EarnWithdrawReview/CTA')).toBeDisabled()
  })

  it('submits the prepared transactions and tracks it', async () => {
    const store = storeWith('idle')
    const { getByTestId } = render(tree(exitParams, store))
    await waitFor(() => expect(getByTestId('EarnWithdrawReview/CTA')).toBeEnabled())
    fireEvent.press(getByTestId('EarnWithdrawReview/CTA'))
    expect(store.getActions()).toContainEqual(
      withdrawStart({
        preparedTransactions: getSerializablePreparedTransactions(possible.transactions),
        rewardsTokens: mockRewardsPositions[1].tokens,
        pool,
        mode: 'exit',
        amount: expect.any(String),
      })
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarnEvents.earn_collect_earnings_press,
      expect.objectContaining({ mode: 'exit', poolId: pool.positionId })
    )
  })

  describe('result in place', () => {
    async function submitThen(status: string) {
      const utils = render(tree(exitParams, storeWith('idle')))
      await waitFor(() => expect(utils.getByTestId('EarnWithdrawReview/CTA')).toBeEnabled())
      fireEvent.press(utils.getByTestId('EarnWithdrawReview/CTA'))
      utils.rerender(tree(exitParams, storeWith(status)))
      return utils
    }

    it('keeps the amount it showed when the earnings refresh to zero', async () => {
      const utils = render(tree(claimParams, storeWith('idle')))
      await waitFor(() => expect(utils.getByTestId('EarnWithdrawReview/CTA')).toBeEnabled())
      const cta = utils.getByTestId('EarnWithdrawReview/CTA')
      const ctaText = String(utils.getByText(/earnFlow.review.ctaWithdraw/).props.children)
      const amount = /"amount":"([^"]+)"/.exec(ctaText)?.[1]
      expect(amount).toBeTruthy()
      expect(amount).not.toBe('US$0.00')
      fireEvent.press(cta)
      utils.rerender(tree(claimParams, storeWith('success', false)))
      expect(utils.getByTestId('EarnWithdrawReview/Success')).toHaveTextContent(
        new RegExp(`earnFlow.result.withdrewTitle.*${amount!.replace(/[$.]/g, '\\$&')}`)
      )
    })

    it('does not show an earlier result before this screen submits', () => {
      const { queryByTestId } = render(tree(exitParams, storeWith('success')))
      expect(queryByTestId('EarnWithdrawReview/Success')).toBeNull()
    })

    it('shows progress, blocks back and the swipe', async () => {
      const { getByTestId, queryByTestId } = await submitThen('loading')
      expect(getByTestId('EarnWithdrawReview/Loading')).toBeTruthy()
      expect(queryByTestId('EarnWithdrawReview/Done')).toBeNull()
      expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({
        headerShown: false,
        gestureEnabled: false,
      })
      expect(pressAndroidBack()).toBe(true)
      expect(navigate).not.toHaveBeenCalled()
    })

    it('shows success and goes to my investments or activity', async () => {
      const { getByTestId } = await submitThen('success')
      expect(getByTestId('EarnWithdrawReview/Success')).toHaveTextContent(
        /earnFlow.result.withdrewDollarsBody/
      )
      fireEvent.press(getByTestId('EarnWithdrawReview/Done'))
      expect(popToScreen).toHaveBeenCalledWith(Screens.EarnHome)
      expect(navigate).toHaveBeenCalledWith(Screens.EarnHome, {
        activeEarnTab: EarnTabType.MyPools,
      })
      fireEvent.press(getByTestId('EarnWithdrawReview/ViewActivity'))
      expect(navigateClearingStack).toHaveBeenCalledWith(Screens.TabNavigator, {
        initialScreen: Screens.TabActivity,
      })
    })

    it.each(['success', 'pending'] as const)(
      'Android back after %s goes to my investments, not the review',
      async (status) => {
        await submitThen(status)
        expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({
          headerShown: false,
          gestureEnabled: false,
        })
        expect(pressAndroidBack()).toBe(true)
        expect(popToScreen).toHaveBeenCalledWith(Screens.EarnHome)
      }
    )

    it('shows pending when the outcome is not known', async () => {
      const { getByTestId } = await submitThen('pending')
      expect(getByTestId('EarnWithdrawReview/Pending')).toBeTruthy()
      expect(getByTestId('EarnWithdrawReview/Done')).toBeTruthy()
    })

    it('on error, retry prepares again and submits fresh transactions', async () => {
      const store = storeWith('error')
      const utils = await submitThen('error')
      utils.rerender(tree(exitParams, store))
      expect(utils.getByTestId('EarnWithdrawReview/Error')).toBeTruthy()
      expect(pressAndroidBack()).toBe(false)
      const calls = jest.mocked(prepareWithdrawAndClaimTransactions).mock.calls.length
      fireEvent.press(utils.getByTestId('EarnWithdrawReview/Retry'))
      await waitFor(() =>
        expect(store.getActions().filter((a) => a.type === withdrawStart.type)).toHaveLength(1)
      )
      expect(store.getActions()[0]).toEqual(withdrawCancel())
      expect(jest.mocked(prepareWithdrawAndClaimTransactions).mock.calls.length).toBe(calls + 1)
    })

    it('on error, cancel returns to the review', async () => {
      const store = storeWith('error')
      const utils = await submitThen('error')
      utils.rerender(tree(exitParams, store))
      fireEvent.press(utils.getByTestId('EarnWithdrawReview/ResultCancel'))
      expect(store.getActions()).toEqual([withdrawCancel()])
      expect(utils.queryByTestId('EarnWithdrawReview/Error')).toBeNull()
      expect(utils.getByTestId('EarnWithdrawReview/CTA')).toBeTruthy()
    })
  })
})
