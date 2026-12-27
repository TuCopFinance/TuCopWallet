import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import { fetchGoldPrice } from 'src/gold/slice'
import { useMoneyBuckets } from 'src/home/useMoneyBuckets'
import TabInvest from 'src/invest/TabInvest'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { createMockStore } from 'test/utils'

jest.mock('src/home/useMoneyBuckets')
jest.mock('src/statsig')

const zero = new BigNumber(0)

function renderInvest({
  goldLocal = zero,
  investedLocal = new BigNumber(250000),
  hasSeenGoldInfo = false,
  hideBalances = false,
  goldPriceMissing = false,
  goldPriceOld = false,
}: {
  goldLocal?: BigNumber
  investedLocal?: BigNumber
  hasSeenGoldInfo?: boolean
  hideBalances?: boolean
  goldPriceMissing?: boolean
  goldPriceOld?: boolean
} = {}) {
  jest.mocked(useMoneyBuckets).mockReturnValue({
    loaded: true,
    pesosLocal: zero,
    dollarsUsd: zero,
    dollarsLocal: zero,
    goldLocal,
    goldPriceMissing,
    goldPriceOld,
    dollarsRateMissing: false,
    investedLocal,
    totalLocal: goldLocal.plus(investedLocal),
    usdToLocalRate: new BigNumber(4000),
    isEmpty: false,
  })
  const store = createMockStore({
    gold: { hasSeenGoldInfo } as never,
    app: { hideBalances },
  })
  const tree = render(
    <Provider store={store}>
      <TabInvest />
    </Provider>
  )
  return { ...tree, store }
}

describe('TabInvest', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getFeatureGate).mockReturnValue(true)
  })

  it('shows the gold and investments values and asks for the gold price', () => {
    const { getByTestId, store } = renderInvest({ goldLocal: new BigNumber(80000) })
    expect(getByTestId('TabInvest/Gold')).toHaveTextContent(/COP\$80\.000/)
    expect(getByTestId('TabInvest/Investments')).toHaveTextContent(/COP\$250\.000/)
    expect(store.getActions()).toContainEqual(fetchGoldPrice())
  })

  it('shows -- for Oro, not a zero value, when there is no gold price', () => {
    const { getByTestId } = renderInvest({ goldLocal: new BigNumber(0), goldPriceMissing: true })
    expect(getByTestId('TabInvest/Gold')).toHaveTextContent(/--/)
    expect(getByTestId('TabInvest/Gold')).not.toHaveTextContent(/\$0\.00/)
  })

  it('says the gold price is out of date under the value when it may be old', () => {
    const { getByTestId } = renderInvest({ goldLocal: new BigNumber(80000), goldPriceOld: true })
    expect(getByTestId('TabInvest/Gold')).toHaveTextContent(/goldFlow.stalePriceBadge/)
  })

  it('masks the values when balances are hidden', () => {
    const { getByTestId } = renderInvest({ hideBalances: true })
    expect(getByTestId('TabInvest/Investments')).toHaveTextContent(/XX,XX/)
  })

  it('opens the gold intro the first time', () => {
    const { getByTestId } = renderInvest()
    fireEvent.press(getByTestId('TabInvest/Gold'))
    expect(navigate).toHaveBeenCalledWith(Screens.GoldInfoScreen)
  })

  it('opens gold directly once the user has gold', () => {
    const { getByTestId } = renderInvest({ goldLocal: new BigNumber(1) })
    fireEvent.press(getByTestId('TabInvest/Gold'))
    expect(navigate).toHaveBeenCalledWith(Screens.GoldHome)
  })

  it('opens gold directly once the intro was seen', () => {
    const { getByTestId } = renderInvest({ hasSeenGoldInfo: true })
    fireEvent.press(getByTestId('TabInvest/Gold'))
    expect(navigate).toHaveBeenCalledWith(Screens.GoldHome)
  })

  it('skips the intro, which invites to buy, when buying gold is off', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { getByTestId } = renderInvest()
    expect(getFeatureGate).toHaveBeenCalledWith(StatsigFeatureGates.SHOW_GOLD)
    fireEvent.press(getByTestId('TabInvest/Gold'))
    expect(navigate).toHaveBeenCalledWith(Screens.GoldHome)
  })

  it('only promises what is on', () => {
    const texts = (...off: StatsigFeatureGates[]) => {
      jest.mocked(getFeatureGate).mockImplementation((gate) => !off.includes(gate))
      const { queryByText, unmount } = renderInvest()
      const shown = [
        'tabInvest.gold.subtitle',
        'tabInvest.gold.subtitleSellOnly',
        'tabInvest.investments.subtitle',
        'tabInvest.investments.subtitlePesosOnly',
        'tabInvest.investments.subtitleDollarsOnly',
        'tabInvest.investments.subtitleNone',
      ].filter((key) => queryByText(key))
      unmount()
      return shown
    }
    expect(texts()).toEqual(['tabInvest.gold.subtitle', 'tabInvest.investments.subtitle'])
    expect(texts(StatsigFeatureGates.SHOW_GOLD)).toEqual([
      'tabInvest.gold.subtitleSellOnly',
      'tabInvest.investments.subtitle',
    ])
    expect(texts(StatsigFeatureGates.SHOW_DOLLAR_FUNDS)).toEqual([
      'tabInvest.gold.subtitle',
      'tabInvest.investments.subtitlePesosOnly',
    ])
    expect(texts(StatsigFeatureGates.SHOW_NEERU_VAULTS)).toEqual([
      'tabInvest.gold.subtitle',
      'tabInvest.investments.subtitleDollarsOnly',
    ])
    expect(
      texts(StatsigFeatureGates.SHOW_NEERU_VAULTS, StatsigFeatureGates.SHOW_DOLLAR_FUNDS)
    ).toEqual(['tabInvest.gold.subtitle', 'tabInvest.investments.subtitleNone'])
  })

  it('opens investments', () => {
    const { getByTestId } = renderInvest()
    fireEvent.press(getByTestId('TabInvest/Investments'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnHome)
  })
})
