import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SwapEvents } from 'src/analytics/Events'
import { isCopFxWeekendPause } from 'src/dollarsSpend/fxMarket'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import SwapScreen from 'src/swap/SwapScreen'
import { useSwapTokens } from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/dollarsSpend/fxMarket', () => ({
  ...jest.requireActual('src/dollarsSpend/fxMarket'),
  isCopFxWeekendPause: jest.fn(() => false),
}))
jest.mock('src/swap/useSwapFlow', () => ({
  ...jest.requireActual('src/swap/useSwapFlow'),
  useSwapTokens: jest.fn(),
}))

function token(tokenId: string, symbol: string, balance: number, decimals = 18) {
  return {
    tokenId,
    networkId: NetworkId['celo-mainnet'],
    address: null,
    symbol,
    name: symbol,
    decimals,
    balance: new BigNumber(balance),
    priceUsd: new BigNumber(1),
    lastKnownPriceUsd: new BigNumber(1),
    priceFetchedAt: Date.now(),
  } as TokenBalance
}

function mockTokens({ pesos = 948500, dollars = 85.2 }: { pesos?: number; dollars?: number }) {
  const list = [
    token(DOLARES_VIRTUAL_TOKEN_ID, 'Dolares', dollars, 2),
    token(networkConfig.copmTokenId, 'COPm', pesos),
    token(networkConfig.usdtTokenId, 'USDT', dollars, 6),
  ]
  jest.mocked(useSwapTokens).mockReturnValue({
    pickerFromTokens: list,
    pickerToTokens: list,
    swappableToTokens: list.slice(1),
    areSwapTokensShuffled: false,
    dollarSnapshots: [],
    dolaresVirtualTokenForPicker: list[0],
  } as unknown as ReturnType<typeof useSwapTokens>)
}

function renderScreen(
  params?: Record<string, unknown>,
  lastPair: unknown = null,
  tokens?: Record<string, unknown>
) {
  const store = createMockStore({ swap: { lastPair } as never, ...(tokens && { tokens }) })
  return render(
    <Provider store={store}>
      <MockedNavigator component={SwapScreen} params={params} />
    </Provider>
  )
}

describe('SwapScreen (pair step)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(isCopFxWeekendPause).mockReturnValue(false)
    mockTokens({})
  })

  it('opens Pesos -> Dólares by default and continues to the amount step', () => {
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapScreen/From/Name')).toHaveTextContent('Pesos')
    expect(getByTestId('SwapScreen/To/Name')).toHaveTextContent('Dólares')
    fireEvent.press(getByTestId('SwapScreen/Continue'))
    expect(navigate).toHaveBeenCalledWith(Screens.SwapEnterAmount, {
      fromTokenId: networkConfig.copmTokenId,
      toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
      origin: 'home',
      totalSteps: 3,
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(SwapEvents.swap_screen_open)
  })

  it('opens with the last swapped pair', () => {
    const { getByTestId } = renderScreen(undefined, {
      fromTokenId: DOLARES_VIRTUAL_TOKEN_ID,
      toTokenId: networkConfig.copmTokenId,
    })
    expect(getByTestId('SwapScreen/From/Name')).toHaveTextContent('Dólares')
    expect(getByTestId('SwapScreen/To/Name')).toHaveTextContent('Pesos')
  })

  it('flips the pair when only the "to" side has money', () => {
    mockTokens({ pesos: 0 })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapScreen/From/Name')).toHaveTextContent('Dólares')
  })

  it('flips the pair with Voltear', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('SwapScreen/Flip'))
    expect(getByTestId('SwapScreen/From/Name')).toHaveTextContent('Dólares')
    expect(AppAnalytics.track).toHaveBeenCalledWith(SwapEvents.swap_switch_tokens, {
      fromTokenId: networkConfig.copmTokenId,
      toTokenId: DOLARES_VIRTUAL_TOKEN_ID,
    })
  })

  it('marks an earn entry with the earn origin', () => {
    const { getByTestId } = renderScreen({ toTokenId: networkConfig.usdtTokenId })
    fireEvent.press(getByTestId('SwapScreen/Continue'))
    expect(navigate).toHaveBeenCalledWith(
      Screens.SwapEnterAmount,
      expect.objectContaining({ toTokenId: networkConfig.usdtTokenId, origin: 'earn' })
    )
  })

  it('marks a swap started from Pagar with the pay origin', () => {
    const { getByTestId } = renderScreen({
      fromTokenId: networkConfig.copmTokenId,
      toTokenId: networkConfig.usdtTokenId,
      returnTo: Screens.BridgeRampPay,
    })
    fireEvent.press(getByTestId('SwapScreen/Continue'))
    expect(navigate).toHaveBeenCalledWith(
      Screens.SwapEnterAmount,
      expect.objectContaining({ origin: 'payKey' })
    )
  })

  it('pauses Dólares -> Pesos on the weekend', () => {
    jest.mocked(isCopFxWeekendPause).mockReturnValue(true)
    const { getByTestId } = renderScreen({
      fromTokenId: DOLARES_VIRTUAL_TOKEN_ID,
      toTokenId: networkConfig.copmTokenId,
    })
    expect(getByTestId('SwapScreen/Paused')).toBeTruthy()
    expect(getByTestId('SwapScreen/Continue')).toBeDisabled()
    expect(AppAnalytics.track).toHaveBeenCalledWith(SwapEvents.swap_cop_fx_paused_shown, {
      context: 'swap',
    })
  })

  it('shows the empty state when there is nothing to swap', () => {
    mockTokens({ pesos: 0, dollars: 0 })
    const { getByTestId } = renderScreen()
    expect(getByTestId('SwapScreen/Empty')).toBeTruthy()
    fireEvent.press(getByTestId('SwapScreen/Empty/Receive'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
  })

  it('shows the spinner, not the empty state, while balances have not loaded', () => {
    mockTokens({ pesos: 0, dollars: 0 })
    const { getByTestId, queryByTestId } = renderScreen(undefined, null, {
      tokenBalances: {},
      error: false,
    })
    expect(getByTestId('SwapScreen/Loading')).toBeTruthy()
    expect(queryByTestId('SwapScreen/Empty')).toBeNull()
  })

  it('says the balances failed, not that there is nothing, when the first load fails', () => {
    mockTokens({ pesos: 0, dollars: 0 })
    const { getByTestId, queryByTestId } = renderScreen(undefined, null, {
      tokenBalances: {},
      error: true,
    })
    expect(getByTestId('SwapScreen/Loading/Error')).toBeTruthy()
    expect(queryByTestId('SwapScreen/Empty')).toBeNull()
  })
})
