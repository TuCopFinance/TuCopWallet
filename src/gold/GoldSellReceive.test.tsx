import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import GoldSellReceive from 'src/gold/GoldSellReceive'
import { setLastSellReceive } from 'src/gold/slice'
import { useDolaresPayToken } from 'src/gold/useGoldBuyFlow'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useTokenInfo } from 'src/tokens/hooks'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { localAmountLabel } from 'src/swap/exchangeFormat'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/gold/useGoldSellFlow')
jest.mock('src/gold/useGoldBuyFlow')
jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useTokenInfo: jest.fn(),
}))

const pesos = {
  tokenId: networkConfig.copmTokenId,
  networkId: NetworkId['celo-mainnet'],
  address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
  symbol: 'COPm',
  name: 'COPm',
  decimals: 18,
  balance: new BigNumber(1000),
  priceUsd: new BigNumber(0.00025),
  lastKnownPriceUsd: new BigNumber(0.00025),
  priceFetchedAt: Date.now(),
} as TokenBalance

const dolares = {
  ...pesos,
  tokenId: 'dolares-virtual',
  address: null,
  symbol: 'Dolares',
  name: 'Dolares',
  decimals: 2,
  priceUsd: new BigNumber(1),
  lastKnownPriceUsd: new BigNumber(1),
} as TokenBalance

function renderScreen(lastSellReceive: 'pesos' | 'dolares' | null = null, priceUsd?: string) {
  const store = createMockStore({ gold: { lastSellReceive } } as any)
  const tree = render(
    <Provider store={store}>
      <MockedNavigator component={GoldSellReceive} params={{ xautAmount: '0.1', priceUsd }} />
    </Provider>
  )
  return { ...tree, store }
}

describe('GoldSellReceive', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useTokenInfo).mockReturnValue(pesos)
    jest.mocked(useDolaresPayToken).mockReturnValue(dolares)
    jest.mocked(useGoldSellFlow).mockReturnValue({
      loading: false,
      canContinue: true,
      canReview: true,
      receiveAmount: new BigNumber(400),
    } as unknown as ReturnType<typeof useGoldSellFlow>)
  })

  it('shows the pesos sold with the gold price from step 1 and passes it on', () => {
    const { store, getByText, getByTestId } = renderScreen(null, '4000')
    const rate = new BigNumber(usdToLocalCurrencyRateSelector(store.getState()) ?? 0)
    const symbol = getLocalCurrencySymbol(store.getState())
    const label = localAmountLabel(
      symbol,
      new BigNumber('0.1').multipliedBy(4000).multipliedBy(rate)
    )
    expect(getByText(new RegExp(label.replace(/[.$]/g, '\\$&')))).toBeTruthy()

    fireEvent.press(getByTestId('GoldSellReceive/pesos'))
    expect(navigate).toHaveBeenCalledWith(
      Screens.GoldSellConfirmation,
      expect.objectContaining({ xautAmount: '0.1', priceUsd: '4000' })
    )
  })

  it('shows both receive options with their own quote', () => {
    const { getByTestId } = renderScreen()
    expect(getByTestId('GoldSellReceive/pesos')).toBeTruthy()
    expect(getByTestId('GoldSellReceive/dolares')).toBeTruthy()
    expect(useGoldSellFlow).toHaveBeenCalledWith(
      expect.objectContaining({ toTokenId: networkConfig.copmTokenId, xautAmount: '0.1' })
    )
    expect(useGoldSellFlow).toHaveBeenCalledWith(
      expect.objectContaining({ toTokenId: networkConfig.usdtTokenId, xautAmount: '0.1' })
    )
  })

  it('remembers the pick and goes to the review', () => {
    const { getByTestId, store } = renderScreen()
    fireEvent.press(getByTestId('GoldSellReceive/dolares'))
    expect(store.getActions()).toContainEqual(setLastSellReceive('dolares'))
    expect(navigate).toHaveBeenCalledWith(Screens.GoldSellConfirmation, {
      toTokenId: networkConfig.usdtTokenId,
      xautAmount: '0.1',
    })
  })

  it('does not let the user pick an option without a quote', () => {
    jest.mocked(useGoldSellFlow).mockReturnValue({
      loading: false,
      canContinue: false,
      receiveAmount: null,
    } as unknown as ReturnType<typeof useGoldSellFlow>)
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('GoldSellReceive/pesos'))
    expect(navigate).not.toHaveBeenCalled()
  })
})
