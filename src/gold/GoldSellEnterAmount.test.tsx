import { getNumberFormatSettings } from 'react-native-localize'
import { fireEvent, render, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import GoldSellEnterAmount from 'src/gold/GoldSellEnterAmount'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { localBalanceLabel } from 'src/swap/exchangeFormat'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/gold/useGoldSellFlow')
jest.mock('src/gold/useXaut0Balance')

const FEED_PRICE_USD = 4000
const TOKEN_LIST_PRICE_USD = 3900
const BALANCE = new BigNumber('0.123456')

let mockFeedPrice: number | null = FEED_PRICE_USD
let mockFeedIsFallback = false

jest.mock('src/gold/selectors', () => {
  const { default: BN } = jest.requireActual('bignumber.js')
  const { default: config } = jest.requireActual('src/web3/networkConfig')
  return {
    ...jest.requireActual('src/gold/selectors'),
    goldPriceUsdSelector: () => mockFeedPrice,
    goldPriceIsFallbackSelector: () => mockFeedIsFallback,
    goldPriceFetchedAtSelector: () => Date.now(),
    xaut0TokenSelector: () => ({
      tokenId: config.xaut0TokenId,
      networkId: 'celo-mainnet',
      address: '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff',
      symbol: 'XAUt0',
      name: 'XAUt0',
      decimals: 6,
      balance: new BN(0),
      priceUsd: new BN(3900),
      lastKnownPriceUsd: new BN(3900),
      priceFetchedAt: Date.now(),
    }),
  }
})

function renderScreen() {
  const store = createMockStore({ gold: { lastSellReceive: null } } as any)
  const tree = render(
    <Provider store={store}>
      <MockedNavigator component={GoldSellEnterAmount} />
    </Provider>
  )
  const rate = new BigNumber(usdToLocalCurrencyRateSelector(store.getState()) ?? 0)
  const symbol = getLocalCurrencySymbol(store.getState())
  return { ...tree, rate, symbol }
}

function typeDigits(getByTestId: (id: string) => any, value: string) {
  for (const digit of value.split('')) {
    fireEvent.press(getByTestId(`digit${digit}`))
  }
}

function lastQuotedOunces() {
  const calls = jest.mocked(useGoldSellFlow).mock.calls
  return calls[calls.length - 1][0].xautAmount
}

function expectedOunces(pesos: BigNumber.Value, rate: BigNumber, priceUsd: number) {
  return new BigNumber(pesos).dividedBy(rate.multipliedBy(priceUsd))
}

describe('GoldSellEnterAmount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFeedPrice = FEED_PRICE_USD
    mockFeedIsFallback = false
    jest.mocked(useXaut0Balance).mockReturnValue({
      balance: BALANCE,
    } as unknown as ReturnType<typeof useXaut0Balance>)
    jest.mocked(useGoldSellFlow).mockReturnValue({
      loading: false,
      canContinue: false,
      issue: null,
      refresh: jest.fn(),
    } as unknown as ReturnType<typeof useGoldSellFlow>)
  })

  it('converts pesos to ounces with the gold feed price and shows ounces, not the token symbol', () => {
    const { getByTestId, rate } = renderScreen()
    expect(rate.gt(0)).toBe(true)
    typeDigits(getByTestId, '10000')

    const ounces = expectedOunces(10000, rate, FEED_PRICE_USD)
    const exchange = getByTestId('GoldSellEnterAmount/ExchangeAmount')
    const ouncesText = within(exchange).getByText(/goldFlow\.home\.ounces/)
    const label = ounces.toFormat(6, BigNumber.ROUND_DOWN)
    expect(ouncesText).toHaveTextContent(new RegExp(label.replace(/\./g, '\\.')))
    expect(within(exchange).queryByText(/XAUt0/)).toBeNull()
    expect(lastQuotedOunces()).toBe(ounces.decimalPlaces(6, BigNumber.ROUND_DOWN).toString())
  })

  it.each([
    ['missing', null, false],
    ['the hardcoded fallback', FEED_PRICE_USD, true],
  ])('falls back to the token list price when the feed price is %s', (_, price, fallback) => {
    mockFeedPrice = price
    mockFeedIsFallback = fallback
    const { getByTestId, rate } = renderScreen()
    typeDigits(getByTestId, '10000')

    // Same conversion as the screen up to the last unit of the 6th decimal.
    const quoted = new BigNumber(lastQuotedOunces())
    const withTokenPrice = expectedOunces(10000, rate, TOKEN_LIST_PRICE_USD)
    expect(quoted.minus(withTokenPrice).abs().lte('0.000001')).toBe(true)
    expect(
      quoted
        .minus(expectedOunces(10000, rate, FEED_PRICE_USD))
        .abs()
        .gt('0.001')
    ).toBe(true)
  })

  it('shows the same gold value as Inicio, Invertir and Oro: balance x feed price x peso rate', () => {
    const { getByText, rate, symbol } = renderScreen()
    const sameAsInicio = BALANCE.multipliedBy(FEED_PRICE_USD).multipliedBy(rate)
    expect(getByText(/swapFlow\.amount\.available/)).toHaveTextContent(
      new RegExp(localBalanceLabel(symbol, sameAsInicio).replace(/[.$]/g, '\\$&'))
    )
  })

  it('Max sells the exact gold balance, whatever the price', () => {
    const { getByTestId, getByText } = renderScreen()
    within(getByTestId('GoldSellEnterAmount/AmountOptions'))
    fireEvent.press(getByText('maxSymbol'))
    expect(lastQuotedOunces()).toBe(BALANCE.toString())
  })

  it('typing the whole peso balance shown never quotes more ounces than the balance', () => {
    const { getByTestId, rate } = renderScreen()
    const balanceLocal = BALANCE.multipliedBy(rate).multipliedBy(FEED_PRICE_USD)
    typeDigits(getByTestId, balanceLocal.integerValue(BigNumber.ROUND_DOWN).toFixed(0))

    expect(new BigNumber(lastQuotedOunces()).lte(BALANCE)).toBe(true)
  })
})

describe.each([
  ['en-US', { decimalSeparator: '.', groupingSeparator: ',' }],
  ['es-CO', { decimalSeparator: ',', groupingSeparator: '.' }],
])('GoldSellEnterAmount keypad with the phone in %s', (_locale, phone) => {
  beforeEach(() => {
    jest.mocked(getNumberFormatSettings).mockReturnValue(phone)
  })

  it.each([
    ['1000', 'COP$1.000'],
    ['50000', 'COP$50.000'],
  ])('%s Pesos quote the ounces for that many Pesos', (keys, shown) => {
    const { getByTestId, rate } = renderScreen()
    for (const key of keys) fireEvent.press(getByTestId(`digit${key}`))
    expect(getByTestId('GoldSellEnterAmount/TokenAmountInput').props.value).toBe(shown)
    // The amount field converts Pesos to ounces rounded half up; the screen then keeps 6 decimals.
    expect(lastQuotedOunces()).toBe(
      expectedOunces(keys, rate, FEED_PRICE_USD)
        .decimalPlaces(6, BigNumber.ROUND_HALF_UP)
        .toString()
    )
  })
})
