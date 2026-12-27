import BigNumber from 'bignumber.js'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import EarnPoolInfoScreen from 'src/earn/poolInfoScreen/EarnPoolInfoScreen'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { EarnPosition } from 'src/positions/types'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { useDollarUsdBalance } from 'src/tokens/hooks'
import { navigateToURI } from 'src/utils/linking'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import {
  mockArbUsdcTokenId,
  mockEarnPositions,
  mockPositions,
  mockTokenBalances,
} from 'test/values'

jest.mock('src/statsig', () => ({
  ...jest.requireActual('src/statsig/__mocks__/index'),
  getFeatureGate: jest.fn(),
}))
jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useDollarUsdBalance: jest.fn(),
}))

const pool = mockEarnPositions[0]
const depositTokenId = pool.dataProps.depositTokenId

function renderScreen(p: EarnPosition, depositBalance = '0') {
  const store = createMockStore({
    tokens: {
      tokenBalances: {
        [depositTokenId]: { ...mockTokenBalances[mockArbUsdcTokenId], balance: depositBalance },
      },
    },
    positions: { positions: mockPositions },
  })
  return render(
    <Provider store={store}>
      <MockedNavigator component={EarnPoolInfoScreen} params={{ pool: p }} />
    </Provider>
  )
}

describe('EarnPoolInfoScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_DOLLAR_FUNDS)
    jest.mocked(useDollarUsdBalance).mockReturnValue(new BigNumber(0))
  })

  describe('without a balance (intro)', () => {
    it('shows the intro with rate, example and rules', () => {
      const { getByTestId, queryByTestId, getByText } = renderScreen(pool)
      expect(getByTestId('EarnPoolInfo/Intro')).toBeTruthy()
      expect(queryByTestId('EarnPoolInfo/Holdings')).toBeNull()
      expect(getByText('earnFlow.intro.questionDollars')).toBeTruthy()
      expect(getByTestId('EarnPoolInfo/Example')).toBeTruthy()
      expect(getByText('earnFlow.intro.dollars1')).toBeTruthy()
      expect(getByText('earnFlow.intro.dollars3')).toBeTruthy()
    })

    it('goes to the amount step when the user holds the deposit token', () => {
      const { getByTestId } = renderScreen(pool, '5')
      fireEvent.press(getByTestId('DepositButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
        pool,
        mode: 'deposit',
        step: { current: 2, total: 3 },
      })
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        EarnEvents.earn_pool_info_tap_deposit,
        expect.objectContaining({ poolId: pool.positionId, hasDepositToken: true })
      )
    })

    it('offers swap and deposit when the gate is on and the user has other dollars', () => {
      jest
        .mocked(getFeatureGate)
        .mockImplementation(
          (gate) =>
            gate === StatsigFeatureGates.SHOW_SWAP_AND_DEPOSIT ||
            gate === StatsigFeatureGates.SHOW_DOLLAR_FUNDS
        )
      jest.mocked(useDollarUsdBalance).mockReturnValue(new BigNumber(3))
      const { getByTestId } = renderScreen(pool)
      fireEvent.press(getByTestId('DepositButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
        pool,
        mode: 'swap-deposit',
        step: { current: 2, total: 3 },
      })
    })

    it('goes to the before-deposit options when the user has nothing to invest', () => {
      const { getByTestId } = renderScreen(pool)
      fireEvent.press(getByTestId('DepositButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnBeforeDeposit, { pool })
    })

    it('disables the CTA when the pool has no deposit shortcut', () => {
      const { getByTestId } = renderScreen({ ...pool, availableShortcutIds: ['withdraw'] }, '5')
      fireEvent.press(getByTestId('DepositButton'))
      expect(navigate).not.toHaveBeenCalled()
    })

    it('hides the CTA when the dollar funds are off', () => {
      jest.mocked(getFeatureGate).mockReturnValue(false)
      const { getByTestId, queryByTestId } = renderScreen(pool, '5')
      expect(getByTestId('EarnPoolInfo/Intro')).toBeTruthy()
      expect(queryByTestId('DepositButton')).toBeNull()
    })

    it('shows the fund details and opens the fund site', () => {
      const { getByTestId } = renderScreen(pool)
      fireEvent.press(getByTestId('EarnPoolInfo/Details'))
      expect(getByTestId('EarnPoolInfo/DetailsSheet/Tvl')).toBeTruthy()
      expect(getByTestId('EarnPoolInfo/DetailsSheet/Age')).toBeTruthy()
      fireEvent.press(getByTestId('EarnPoolInfo/DetailsSheet/ViewSite'))
      expect(navigateToURI).toHaveBeenCalledWith(pool.dataProps.manageUrl)
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        EarnEvents.earn_pool_info_view_pool,
        expect.objectContaining({ poolId: pool.positionId })
      )
    })
  })

  describe('with a balance (holdings)', () => {
    const funded = { ...pool, balance: '10' }

    it('shows what the user has and the rate', () => {
      const { getByTestId, queryByTestId } = renderScreen(funded)
      expect(getByTestId('EarnPoolInfo/Holdings')).toBeTruthy()
      expect(queryByTestId('EarnPoolInfo/Intro')).toBeNull()
      expect(getByTestId('EarnPoolInfo/Total')).toBeTruthy()
      expect(getByTestId('EarnPoolInfo/Rate')).toBeTruthy()
    })

    it('hides the invested/earned split when interest cannot be separated', () => {
      const { queryByTestId } = renderScreen({
        ...funded,
        dataProps: { ...funded.dataProps, cantSeparateCompoundedInterest: true },
      })
      expect(queryByTestId('EarnPoolInfo/Invested')).toBeNull()
      expect(queryByTestId('EarnPoolInfo/Earned')).toBeNull()
    })

    it('opens the withdraw choice', () => {
      const { getByTestId } = renderScreen(funded)
      fireEvent.press(getByTestId('WithdrawButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnWithdrawChoose, { pool: funded })
      expect(AppAnalytics.track).toHaveBeenCalledWith(
        EarnEvents.earn_pool_info_tap_withdraw,
        expect.objectContaining({ poolId: funded.positionId, poolAmount: '10' })
      )
    })

    it('takes no new money when the dollar funds are off, and still lets the user withdraw', () => {
      jest.mocked(getFeatureGate).mockReturnValue(false)
      const { getByTestId, queryByTestId } = renderScreen(funded, '5')
      expect(queryByTestId('DepositButton')).toBeNull()
      fireEvent.press(getByTestId('WithdrawButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnWithdrawChoose, { pool: funded })
    })

    it('invests more in two steps', () => {
      const { getByTestId } = renderScreen(funded, '5')
      fireEvent.press(getByTestId('DepositButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
        pool: funded,
        mode: 'deposit',
        step: { current: 1, total: 2 },
      })
    })
  })
})
