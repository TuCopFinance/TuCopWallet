import { fireEvent, render, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import GoldSellEnterAmount from 'src/gold/GoldSellEnterAmount'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/gold/useGoldSellFlow')
jest.mock('src/gold/useXaut0Balance')

const GOLD_PRICE_USD = 4000

jest.mock('src/gold/selectors', () => {
  const { default: BN } = jest.requireActual('bignumber.js')
  const { default: config } = jest.requireActual('src/web3/networkConfig')
  return {
    ...jest.requireActual('src/gold/selectors'),
    xaut0TokenSelector: () => ({
      tokenId: config.xaut0TokenId,
      networkId: 'celo-mainnet',
      address: '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff',
      symbol: 'XAUt0',
      name: 'XAUt0',
      decimals: 6,
      balance: new BN(0),
      priceUsd: new BN(4000),
      lastKnownPriceUsd: new BN(4000),
      priceFetchedAt: Date.now(),
    }),
  }
})

describe('GoldSellEnterAmount', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useXaut0Balance).mockReturnValue({
      balance: new BigNumber(1),
    } as unknown as ReturnType<typeof useXaut0Balance>)
    jest.mocked(useGoldSellFlow).mockReturnValue({
      loading: false,
      canContinue: false,
      issue: null,
      refresh: jest.fn(),
    } as unknown as ReturnType<typeof useGoldSellFlow>)
  })

  it('shows the ounces for an amount typed in pesos, not the token symbol', () => {
    const store = createMockStore({ gold: { lastSellReceive: null } } as any)
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={GoldSellEnterAmount} />
      </Provider>
    )

    for (const digit of ['1', '0', '0', '0', '0']) {
      fireEvent.press(getByTestId(`digit${digit}`))
    }

    const rate = new BigNumber(usdToLocalCurrencyRateSelector(store.getState()) ?? 0)
    expect(rate.gt(0)).toBe(true)
    const expectedOunces = new BigNumber(10000)
      .dividedBy(rate.multipliedBy(GOLD_PRICE_USD))
      .toFormat(6, BigNumber.ROUND_DOWN)

    const exchange = getByTestId('GoldSellEnterAmount/ExchangeAmount')
    const ouncesText = within(exchange).getByText(/goldFlow\.home\.ounces/)
    expect(ouncesText).toHaveTextContent(new RegExp(expectedOunces.replace(/\./g, '\\.')))
    expect(within(exchange).queryByText(/XAUt0/)).toBeNull()
  })
})
