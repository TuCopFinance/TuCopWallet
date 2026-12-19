import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import { navigate } from 'src/navigator/NavigationService'
import { getFeatureGate, getMultichainFeatures } from 'src/statsig'
import TabWallet from 'src/tokens/TabWallet'
import { NetworkId } from 'src/transactions/types'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import { mockCkesAddress, mockCkesTokenId, mockCusdAddress, mockCusdTokenId } from 'test/values'

jest.mock('src/statsig')

function getStore({ zeroBalance = false }: { zeroBalance?: boolean } = {}) {
  return {
    tokens: {
      tokenBalances: {
        [mockCkesTokenId]: {
          tokenId: mockCkesTokenId,
          priceUsd: '0.0078',
          address: mockCkesAddress,
          symbol: 'cKES',
          imageUrl:
            'https://raw.githubusercontent.com/ubeswap/default-token-list/master/assets/asset_cKES.png',
          name: 'Celo Kenyan Shilling',
          decimals: 18,
          balance: zeroBalance ? '0' : '1000',
          isFeeCurrency: true,
          canTransferWithComment: true,
          priceFetchedAt: Date.now(),
          networkId: NetworkId['celo-mainnet'],
        },
        [mockCusdTokenId]: {
          tokenId: mockCusdTokenId,
          priceUsd: '1.001',
          address: mockCusdAddress,
          symbol: 'cUSD',
          imageUrl:
            'https://raw.githubusercontent.com/ubeswap/default-token-list/master/assets/asset_cUSD.png',
          name: 'Celo Dollar',
          decimals: 18,
          balance: zeroBalance ? '0' : '10',
          isFeeCurrency: true,
          canTransferWithComment: true,
          priceFetchedAt: Date.now(),
          networkId: NetworkId['celo-mainnet'],
        },
      },
    },
  }
}

describe('TabWallet', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getFeatureGate).mockRestore()
    jest.mocked(getMultichainFeatures).mockReturnValue({
      showBalances: [NetworkId['celo-mainnet']],
    })
  })
  it('shows correct total balance, cKES and cUSD line items when tokens have balance', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore(getStore())}>
        <MockedNavigator component={TabWallet} />
      </Provider>
    )
    // Front card is now 'pesos' (COPm only). cKES and cUSD are not COPm so the
    // pesos balance will be 0 in this store; the card still renders.
    expect(getByTestId('BalanceCard/pesos/Front')).toBeTruthy()
    fireEvent.press(getByTestId('TabWallet/SeeMoreCoins'))
    expect(getByTestId('cKESBalance')).toHaveTextContent('1,000.00 cKES')
    expect(getByTestId('cUSDBalance')).toHaveTextContent('10.00 cUSD')
  })
  it('shows cKES and cUSD line items when tokens do not have balance', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore(getStore({ zeroBalance: true }))}>
        <MockedNavigator component={TabWallet} />
      </Provider>
    )
    expect(getByTestId('BalanceCard/pesos/Front')).toBeTruthy()
    fireEvent.press(getByTestId('TabWallet/SeeMoreCoins'))
    expect(getByTestId('cKESBalance')).toHaveTextContent('0.00 cKES')
    expect(getByTestId('cUSDBalance')).toHaveTextContent('0.00 cUSD')
  })
  it('tapping asset navigates to TokenDetails screen', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore(getStore())}>
        <MockedNavigator component={TabWallet} />
      </Provider>
    )
    fireEvent.press(getByTestId('TabWallet/SeeMoreCoins'))
    fireEvent.press(getByTestId('cKESSymbol'))
    expect(navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: mockCkesTokenId })
  })

  function renderWallet(store = createMockStore(getStore())) {
    return render(
      <Provider store={store}>
        <MockedNavigator component={TabWallet} />
      </Provider>
    )
  }

  it('keeps the quick actions under the balance cards', () => {
    const { getByTestId } = renderWallet()
    expect(getByTestId('Header/SendMoney')).toBeTruthy()
    expect(getByTestId('Header/ReceiveMoney')).toBeTruthy()
  })

  it('always lists Pesos and Dolares, and Dolares opens its own detail', () => {
    const { getByTestId } = renderWallet()
    expect(getByTestId('PesosBalanceItem')).toBeTruthy()
    fireEvent.press(getByTestId('DollarsBalanceItem'))
    expect(navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: 'virtual:dolares' })
  })

  it('keeps other coins behind "Ver mas monedas"', () => {
    const { getByTestId, queryByTestId } = renderWallet()
    expect(queryByTestId('cKESBalance')).toBeNull()
    fireEvent.press(getByTestId('TabWallet/SeeMoreCoins'))
    expect(getByTestId('cKESBalance')).toBeTruthy()
  })

  it('says there is no money yet when everything is zero', () => {
    const { getByTestId } = renderWallet(createMockStore(getStore({ zeroBalance: true })))
    expect(getByTestId('TabWallet/Total/Empty')).toHaveTextContent('walletTab.noMoneyYet')
  })

  it('masks the rows when balances are hidden', () => {
    const { getByTestId } = renderWallet(
      createMockStore({ ...getStore(), app: { hideBalances: true } })
    )
    expect(getByTestId('DollarsBalanceItem/Amount')).toHaveTextContent('••••••')
    expect(getByTestId('PesosBalanceItem/Amount')).toHaveTextContent('••••••')
  })

  it('shows the investments row and opens the Oro explainer', () => {
    const { getByTestId } = renderWallet()
    fireEvent.press(getByTestId('OtherInvestmentsItem'))
    expect(navigate).toHaveBeenCalledWith('EarnHome')
    fireEvent.press(getByTestId('TabWallet/GoldHowItWorks'))
    expect(navigate).toHaveBeenCalledWith('GoldInfoScreen')
  })

  it('shows the offline notice with a retry when the network is down', () => {
    const store = createMockStore({ ...getStore(), networkInfo: { connected: false } })
    const { getByTestId } = renderWallet(store)
    fireEvent.press(getByTestId('TabWallet/OfflineRetry'))
    expect(store.getActions().map((action) => action.type)).toContain('HOME/REFRESH_BALANCES')
  })

  it('hides the offline notice when online', () => {
    expect(renderWallet().queryByTestId('TabWallet/OfflineBar')).toBeNull()
  })
})
