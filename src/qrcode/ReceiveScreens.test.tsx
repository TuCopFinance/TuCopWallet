import Clipboard from '@react-native-clipboard/clipboard'
import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { showToast } from 'src/components/showToast'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import ReceiveFromExchange from 'src/qrcode/ReceiveFromExchange'
import ReceiveTokens, { contractFromTokenId } from 'src/qrcode/ReceiveTokens'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/components/showToast')

const ADDRESS = '0x0000000000000000000000000000000000007e57'

describe('ReceiveFromExchange', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the steps, the address and the network warning, and copies', () => {
    const store = createMockStore({ web3: { account: ADDRESS } })
    const { getByTestId } = render(
      <Provider store={store}>
        <ReceiveFromExchange {...getMockStackScreenProps(Screens.ReceiveFromExchange)} />
      </Provider>
    )
    expect(getByTestId('ReceiveFromExchange/Steps/2')).toHaveTextContent(
      'receiveFlow.exchange.step3'
    )
    expect(getByTestId('ReceiveFromExchange/Address')).toHaveTextContent(ADDRESS)
    expect(getByTestId('ReceiveFromExchange/Warning')).toBeTruthy()

    fireEvent.press(getByTestId('ReceiveFromExchange/Copy'))
    expect(Clipboard.setString).toHaveBeenCalledWith(ADDRESS)
    expect(showToast).toHaveBeenCalledWith({
      title: 'receiveFlow.copiedTitle',
      message: 'receiveFlow.copiedBody',
    })

    fireEvent.press(getByTestId('ReceiveFromExchange/SeeCoins'))
    expect(navigate).toHaveBeenCalledWith(Screens.ReceiveTokens)
  })
})

describe('ReceiveTokens', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('derives a checksummed contract from a token id', () => {
    expect(
      contractFromTokenId('celo-mainnet:0xcebA9300f2b948710d2653dD7B07f33A8B32118C'.toLowerCase())
    ).toBe('0xcebA9300f2b948710d2653dD7B07f33A8B32118C')
    expect(contractFromTokenId('celo-mainnet:native')).toBeNull()
  })

  it('names every coin before the token list loads', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore({})}>
        <ReceiveTokens {...getMockStackScreenProps(Screens.ReceiveTokens)} />
      </Provider>
    )
    expect(getByTestId('ReceiveTokens/Row/USDC')).toHaveTextContent(/sendFlow.token.dollars USDC/)
    expect(getByTestId('ReceiveTokens/Row/COPm')).toHaveTextContent(/sendFlow.token.pesos COPm/)
  })

  it('lists the coins with their contracts for comparing only', () => {
    const tokenId = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C'.toLowerCase()
    const usdc = `celo-mainnet:${tokenId}`
    const previous = networkConfig.usdcTokenId
    networkConfig.usdcTokenId = usdc
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [usdc]: {
            tokenId: usdc,
            networkId: 'celo-mainnet' as any,
            address: tokenId,
            symbol: 'USDC',
            decimals: 6,
            balance: '0',
            priceUsd: '1',
          },
        },
      },
    })
    const { getByTestId } = render(
      <Provider store={store}>
        <ReceiveTokens {...getMockStackScreenProps(Screens.ReceiveTokens)} />
      </Provider>
    )
    const row = getByTestId('ReceiveTokens/Row/USDC')
    expect(row).toHaveTextContent(/sendFlow.token.dollars USDC/)
    expect(row).toHaveTextContent(/0xcebA9300f2b948710d2653dD7B07f33A8B32118C/)
    fireEvent.press(row)
    expect(Clipboard.setString).not.toHaveBeenCalled()
    expect(getByTestId('ReceiveTokens/NotYours')).toHaveTextContent(
      'receiveFlow.tokens.notYourAddress'
    )
    expect(getByTestId('ReceiveTokens/Warning')).toBeTruthy()
    networkConfig.usdcTokenId = previous
  })
})
