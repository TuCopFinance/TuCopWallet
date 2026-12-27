import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import { SendOrigin } from 'src/analytics/types'
import { refreshAllBalances } from 'src/home/actions'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RecipientType } from 'src/recipients/recipient'
import SendSelectToken from 'src/send/SendSelectToken'
import { COPmFirstTokensListSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { getFeatureGate } from 'src/statsig'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/tokens/selectors', () => ({
  ...jest.requireActual('src/tokens/selectors'),
  COPmFirstTokensListSelector: jest.fn(),
}))

function token(tokenId: string, symbol: string, balance: number, priceUsd = 1): TokenBalance {
  return {
    tokenId,
    symbol,
    name: symbol,
    address: tokenId.split(':')[1] ?? null,
    networkId: NetworkId['celo-mainnet'],
    decimals: 18,
    balance: new BigNumber(balance),
    priceUsd: new BigNumber(priceUsd),
    lastKnownPriceUsd: new BigNumber(priceUsd),
    priceFetchedAt: Date.now(),
  } as TokenBalance
}

const pesos = token(networkConfig.copmTokenId, 'COPm', 948500, 0.00025)
const usdc = token(networkConfig.usdcTokenId, 'USDC', 60)
const usdm = token(networkConfig.usdmTokenId, 'USDm', 10)
const usdt = token(networkConfig.usdtTokenId, 'USDT', 0)
const gold = token(networkConfig.xaut0TokenId, 'XAUt0', 0.01, 4000)

const recipient = {
  address: `0x${'ab'.repeat(20)}`,
  name: 'Mama',
  recipientType: RecipientType.Address,
}
const baseParams = { recipient, isFromScan: false, origin: SendOrigin.AppSendFlow }

// The token list itself comes from the mocked selector; the store only needs
// some stored balances so the screen treats the first load as done.
const loadedStore = { tokens: { tokenBalances: { [networkConfig.copmTokenId]: {} } } }

function renderScreen(tokens: TokenBalance[], storeOverrides: object = loadedStore) {
  jest.mocked(COPmFirstTokensListSelector).mockReturnValue(tokens)
  const base = getMockStackScreenProps(Screens.SendSelectToken, baseParams)
  const props = { ...base, navigation: { ...base.navigation, replace: jest.fn() } }
  const store = createMockStore(storeOverrides)
  const tree = render(
    <Provider store={store}>
      <SendSelectToken {...props} />
    </Provider>
  )
  return { ...tree, props, store }
}

jest.mock('src/statsig')

describe('SendSelectToken', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows Pesos, Dolares, Oro and the other currencies row', () => {
    const { getByTestId, getByText } = renderScreen([pesos, usdc, usdm, usdt, gold])
    expect(getByText('sendFlow.token.for, {"name":"Mama"}')).toBeTruthy()
    expect(getByTestId('SendTokenGroups/Pesos')).toBeTruthy()
    expect(getByTestId('SendTokenGroups/Dollars')).toBeTruthy()
    expect(getByTestId('SendTokenGroups/Gold')).toBeTruthy()
    expect(getByTestId('SendTokenGroups/More')).toBeTruthy()
  })

  it('shows the gold balance in ounces with 6 decimals, rounded down', () => {
    const { getByText } = renderScreen([
      pesos,
      token(networkConfig.xaut0TokenId, 'XAUt0', 0.0123459, 4000),
    ])
    expect(getByText('sendFlow.token.goldOz, {"amount":"0,012345"}')).toBeTruthy()
  })

  it('goes to the amount with the chosen token', () => {
    const { getByTestId } = renderScreen([pesos, usdc, gold])
    fireEvent.press(getByTestId('SendTokenGroups/Pesos'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.copmTokenId,
      tokenStepShown: true,
    })
  })

  it('uses the only dollar token with balance directly', () => {
    const { getByTestId } = renderScreen([pesos, usdc, usdt])
    fireEvent.press(getByTestId('SendTokenGroups/Dollars'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.usdcTokenId,
      tokenStepShown: true,
    })
  })

  it('opens the dollar list when several dollar tokens have balance', () => {
    const { getByTestId, queryByTestId } = renderScreen([pesos, usdc, usdm, usdt, gold])
    fireEvent.press(getByTestId('SendTokenGroups/Dollars'))
    expect(navigate).not.toHaveBeenCalled()
    expect(getByTestId('SendOtherTokens/USDC')).toBeTruthy()
    // Only funded dollar tokens from the Dolares row.
    expect(queryByTestId('SendOtherTokens/USDT')).toBeNull()
    expect(queryByTestId('SendOtherTokens/XAUt0')).toBeNull()
    expect(queryByTestId('SendOtherTokens/Missing')).toBeNull()
    fireEvent.press(getByTestId('SendOtherTokens/USDm'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.usdmTokenId,
      tokenStepShown: true,
    })
  })

  it('links a missing dollar token to the exchange from pesos', () => {
    const { getByTestId } = renderScreen([pesos, usdc, usdt])
    fireEvent.press(getByTestId('SendOtherTokens/GetIt'))
    expect(navigate).toHaveBeenCalledWith(Screens.SwapScreenWithBack, {
      fromTokenId: networkConfig.copmTokenId,
      toTokenId: networkConfig.usdtTokenId,
    })
  })

  it('does not send to the exchange when Cambiar is off', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderScreen([pesos, usdc, usdm, usdt, gold])
    fireEvent.press(getByTestId('SendTokenGroups/More'))
    expect(getByTestId('SendOtherTokens/USDT')).toBeDisabled()
    expect(queryByTestId('SendOtherTokens/Missing')).toBeNull()
    jest.mocked(getFeatureGate).mockReturnValue(true)
  })

  it('skips to the amount when only one token has balance', () => {
    const { props, toJSON } = renderScreen([pesos, usdt])
    expect(toJSON()).toBeNull()
    expect(props.navigation.replace).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.copmTokenId,
    })
  })

  it('waits for the first balance load before deciding to skip', () => {
    const { props, getByTestId } = renderScreen([pesos, usdt], { tokens: { tokenBalances: {} } })
    expect(getByTestId('SendSelectToken/Loading')).toBeTruthy()
    expect(props.navigation.replace).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('shows the empty state when no token has balance', () => {
    const { props, getByTestId } = renderScreen([{ ...pesos, balance: new BigNumber(0) }, usdt])
    expect(getByTestId('SendSelectToken/Empty')).toBeTruthy()
    expect(props.navigation.replace).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('SendSelectToken/Receive'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
  })

  it('lists every currency from the other currencies row', () => {
    const { getByTestId } = renderScreen([pesos, usdc, usdm, usdt, gold])
    fireEvent.press(getByTestId('SendTokenGroups/More'))
    expect(getByTestId('SendOtherTokens/USDT')).toBeDisabled()
    expect(getByTestId('SendOtherTokens/Missing')).toBeTruthy()
  })

  it('offers a retry when the first balance load failed', () => {
    const { getByTestId, queryByTestId, store } = renderScreen([], {
      tokens: { tokenBalances: {}, error: true },
    })
    expect(getByTestId('SendSelectToken/Loading/Error')).toBeTruthy()
    expect(queryByTestId('SendSelectToken/Loading')).toBeNull()
    fireEvent.press(getByTestId('SendSelectToken/Loading/Retry'))
    expect(store.getActions()).toEqual([refreshAllBalances()])
    // The spinner comes back while the retry runs.
    expect(getByTestId('SendSelectToken/Loading')).toBeTruthy()
  })
})
