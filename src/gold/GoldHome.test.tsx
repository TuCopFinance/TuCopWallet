import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import GoldHome from 'src/gold/GoldHome'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/gold/useXaut0Balance')

function renderGold(balance: number) {
  jest.mocked(useXaut0Balance).mockReturnValue({
    balance: new BigNumber(balance),
    loading: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useXaut0Balance>)
  const store = createMockStore({
    gold: { goldPriceUsd: 4000, priceFetchStatus: 'success' },
  } as never)
  return render(
    <Provider store={store}>
      <MockedNavigator component={GoldHome} />
    </Provider>
  )
}

describe('GoldHome', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getFeatureGate).mockReturnValue(true)
  })

  it('offers to buy and sell', () => {
    const { getByTestId } = renderGold(1)
    fireEvent.press(getByTestId('GoldHome/BuyButton'))
    expect(navigate).toHaveBeenCalledWith(Screens.GoldBuyPayWith)
    fireEvent.press(getByTestId('GoldHome/SellButton'))
    expect(navigate).toHaveBeenCalledWith(Screens.GoldSellEnterAmount)
  })

  describe('with buying off', () => {
    beforeEach(() => {
      jest
        .mocked(getFeatureGate)
        .mockImplementation((gate) => gate !== StatsigFeatureGates.SHOW_GOLD)
    })

    it('still shows and sells the gold the user has', () => {
      const { getByTestId, queryByTestId } = renderGold(1)
      expect(queryByTestId('GoldHome/BuyButton')).toBeNull()
      expect(getByTestId('GoldHome/HoldingsCard')).toBeTruthy()
      fireEvent.press(getByTestId('GoldHome/SellButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.GoldSellEnterAmount)
    })

    it('does not invite a user without gold to buy', () => {
      const { getByText, queryByText, queryByTestId } = renderGold(0)
      expect(getByText('goldFlow.home.buyOffBody')).toBeTruthy()
      expect(queryByText(/goldFlow.home.emptyBody/)).toBeNull()
      expect(queryByTestId('GoldHome/SellButton')).toBeNull()
    })
  })
})
