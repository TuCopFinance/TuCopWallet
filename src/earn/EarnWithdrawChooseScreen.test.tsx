import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import EarnWithdrawChooseScreen from 'src/earn/EarnWithdrawChooseScreen'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import { mockEarnPositions, mockPositions, mockRewardsPositions } from 'test/values'

const pool = {
  ...mockEarnPositions[0],
  balance: '10',
  dataProps: {
    ...mockEarnPositions[0].dataProps,
    rewardsPositionIds: mockRewardsPositions.map((p) => p.positionId),
  },
}

function renderScreen(withRewards: boolean, rewards = mockRewardsPositions) {
  const store = createMockStore({
    positions: {
      positions: withRewards ? [...mockPositions, ...rewards] : mockPositions,
    },
  })
  return render(
    <Provider store={store}>
      <MockedNavigator component={EarnWithdrawChooseScreen} params={{ pool }} />
    </Provider>
  )
}

describe('EarnWithdrawChooseScreen', () => {
  beforeEach(() => jest.clearAllMocks())

  it('shows part, earnings and all when there are earnings to collect', () => {
    const { getByTestId, getByText } = renderScreen(true)
    expect(getByText('earnFlow.withdrawStep.whatQuestion')).toBeTruthy()
    expect(getByTestId('EarnWithdrawChoose/Part')).toBeTruthy()
    expect(getByTestId('EarnWithdrawChoose/Earnings')).toBeTruthy()
    expect(getByTestId('EarnWithdrawChoose/All')).toBeTruthy()
  })

  it('hides the earnings option when there is nothing to collect', () => {
    const { queryByTestId } = renderScreen(false)
    expect(queryByTestId('EarnWithdrawChoose/Earnings')).toBeNull()
  })

  it('hides the earnings option when the earned amount is zero', () => {
    const zeroRewards = mockRewardsPositions.map((position) => ({
      ...position,
      tokens: position.tokens.map((token) => ({ ...token, balance: '0' })),
    }))
    const { queryByTestId } = renderScreen(true, zeroRewards as typeof mockRewardsPositions)
    expect(queryByTestId('EarnWithdrawChoose/Earnings')).toBeNull()
  })

  it('withdraws a part through the amount step', () => {
    const { getByTestId } = renderScreen(true)
    fireEvent.press(getByTestId('EarnWithdrawChoose/Part'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
      pool,
      mode: 'withdraw',
      step: { current: 2, total: 3 },
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarnEvents.earn_select_withdraw_type,
      expect.objectContaining({ type: 'withdraw', poolId: pool.positionId })
    )
  })

  it('collects only the earnings', () => {
    const { getByTestId } = renderScreen(true)
    fireEvent.press(getByTestId('EarnWithdrawChoose/Earnings'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnConfirmationScreen, {
      pool,
      mode: 'claim-rewards',
      useMax: true,
    })
  })

  it('withdraws everything', () => {
    const { getByTestId } = renderScreen(true)
    fireEvent.press(getByTestId('EarnWithdrawChoose/All'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnConfirmationScreen, {
      pool,
      mode: 'exit',
      useMax: true,
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarnEvents.earn_select_withdraw_type,
      expect.objectContaining({ type: 'exit' })
    )
  })
})
