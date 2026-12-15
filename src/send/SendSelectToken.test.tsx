import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import { SendOrigin } from 'src/analytics/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RecipientType } from 'src/recipients/recipient'
import SendSelectToken from 'src/send/SendSelectToken'
import { COPmFirstTokensListSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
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

function renderScreen(tokens: TokenBalance[]) {
  jest.mocked(COPmFirstTokensListSelector).mockReturnValue(tokens)
  const base = getMockStackScreenProps(Screens.SendSelectToken, baseParams)
  const props = { ...base, navigation: { ...base.navigation, replace: jest.fn() } }
  const tree = render(
    <Provider store={createMockStore({})}>
      <SendSelectToken {...props} />
    </Provider>
  )
  return { ...tree, props }
}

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

  it('goes to the amount with the chosen token', () => {
    const { getByTestId } = renderScreen([pesos, usdc, gold])
    fireEvent.press(getByTestId('SendTokenGroups/Pesos'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.copmTokenId,
    })
  })

  it('uses the only dollar token with balance directly', () => {
    const { getByTestId } = renderScreen([pesos, usdc, usdt])
    fireEvent.press(getByTestId('SendTokenGroups/Dollars'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.usdcTokenId,
    })
  })

  it('opens the dollar list when several dollar tokens have balance', () => {
    const { getByTestId } = renderScreen([pesos, usdc, usdm, usdt])
    fireEvent.press(getByTestId('SendTokenGroups/Dollars'))
    expect(navigate).not.toHaveBeenCalled()
    expect(getByTestId('SendOtherTokens/USDC')).toBeTruthy()
    expect(getByTestId('SendOtherTokens/USDT')).toBeDisabled()
    fireEvent.press(getByTestId('SendOtherTokens/USDm'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.usdmTokenId,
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

  it('skips to the amount when only one token has balance', () => {
    const { props, toJSON } = renderScreen([pesos, usdt])
    expect(toJSON()).toBeNull()
    expect(props.navigation.replace).toHaveBeenCalledWith(Screens.SendEnterAmount, {
      ...baseParams,
      defaultTokenIdOverride: networkConfig.copmTokenId,
    })
  })
})
