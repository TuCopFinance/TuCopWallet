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

function renderGold(balance: number, gold: Record<string, unknown> = {}) {
  jest.mocked(useXaut0Balance).mockReturnValue({
    balance: new BigNumber(balance),
    loading: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useXaut0Balance>)
  const store = createMockStore({
    gold: { goldPriceUsd: 4000, priceFetchStatus: 'success', ...gold },
  } as never)
  return render(
    <Provider store={store}>
      <MockedNavigator component={GoldHome} />
    </Provider>
  )
}

describe('GoldHome', () => {
  it('shows ounces, not 0 pesos, when the dollar rate is missing', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    jest.mocked(useXaut0Balance).mockReturnValue({
      balance: new BigNumber(1),
      loading: false,
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useXaut0Balance>)
    const store = createMockStore({
      gold: { goldPriceUsd: 4000, priceFetchStatus: 'success' },
      localCurrency: { usdToLocalRate: null },
    } as never)
    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={GoldHome} />
      </Provider>
    )
    expect(getByTestId('GoldHome/OuncesOnly')).toBeTruthy()
    expect(queryByTestId('GoldHome/Value')).toBeNull()
  })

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

  describe('when every price source failed', () => {
    it('shows the last real price with the old-price badge, sells, and does not buy', () => {
      const { getByTestId, getByText } = renderGold(1, { goldPriceProviderSource: 'hardcoded' })
      expect(getByTestId('GoldHome/Price')).not.toHaveTextContent('--')
      expect(getByText('goldFlow.stalePriceBadge')).toBeTruthy()
      expect(getByTestId('GoldHome/Value')).toBeTruthy()
      expect(getByTestId('GoldHome/BuyButton')).toBeDisabled()
      fireEvent.press(getByTestId('GoldHome/SellButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.GoldSellEnterAmount)
    })

    it('also marks the kept price as old when the last refresh failed', () => {
      const { getByTestId } = renderGold(1, { priceFetchStatus: 'error' })
      expect(getByTestId('GoldHome/Price')).not.toHaveTextContent('--')
      expect(getByTestId('GoldHome/StalePrice')).toBeTruthy()
    })

    it('hides the change for today when the price is old', () => {
      const { queryByText, getByTestId } = renderGold(1, {
        goldPrice24hChange: 1.2,
        priceFetchStatus: 'error',
      })
      expect(getByTestId('GoldHome/StalePrice')).toBeTruthy()
      expect(queryByText(/goldFlow.home.changeToday/)).toBeNull()
    })

    it('shows no change for today when nobody knows it', () => {
      const { queryByText } = renderGold(1, { goldPrice24hChange: null })
      expect(queryByText(/goldFlow.home.changeToday/)).toBeNull()
    })

    it('puts the old-price notice in the price row', () => {
      const { getByTestId } = renderGold(1, { goldPriceProviderSource: 'hardcoded' })
      expect(getByTestId('GoldHome/StalePrice')).toBeTruthy()
    })

    it('with no saved price still lets the user sell, in ounces', () => {
      const { getByTestId, queryByTestId } = renderGold(1, {
        goldPriceUsd: null,
        goldPriceProviderSource: 'hardcoded',
      })
      expect(getByTestId('GoldHome/NoPrice')).toBeTruthy()
      expect(queryByTestId('GoldHome/Value')).toBeNull()
      expect(getByTestId('GoldHome/BuyButton')).toBeDisabled()
      expect(getByTestId('GoldHome/SellButton')).toBeEnabled()
      fireEvent.press(getByTestId('GoldHome/SellButton'))
      expect(navigate).toHaveBeenCalledWith(Screens.GoldSellEnterAmount)
    })
  })
})
