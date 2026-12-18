import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import { AssetsEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TokenBalance } from 'src/tokens/slice'
import { TokenBalanceItem } from 'src/tokens/TokenBalanceItem'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'
import { mockCusdAddress } from 'test/values'

let mockTokenInfo: TokenBalance

describe('TokenBalanceItem', () => {
  beforeEach(() => {
    mockTokenInfo = {
      balance: new BigNumber('10'),
      priceUsd: new BigNumber('1'),
      lastKnownPriceUsd: new BigNumber('1'),
      symbol: 'cUSD',
      isFeeCurrency: true,
      canTransferWithComment: true,
      priceFetchedAt: Date.now(),
      decimals: 18,
      name: 'Celo Dollar',
      imageUrl: '',
      tokenId: `celo-mainnet:${mockCusdAddress}`,
      networkId: 'celo-mainnet',
    } as any
  })

  it('displays correctly', () => {
    const { getByText, queryByTestId } = render(
      <Provider store={createMockStore({})}>
        <TokenBalanceItem token={mockTokenInfo} />
      </Provider>
    )

    expect(getByText('Celo Dollar')).toBeTruthy()
    expect(getByText('10.00 assets.dollars')).toBeTruthy()
    expect(queryByTestId('BridgeLabel')).toBeFalsy()
  })

  it('displays correctly when balances are hidden', () => {
    const { getByText, queryByTestId, queryByText } = render(
      <Provider store={createMockStore()}>
        <TokenBalanceItem token={mockTokenInfo} hideBalances={true} />
      </Provider>
    )

    expect(getByText('Celo Dollar')).toBeTruthy()
    expect(queryByText('10.00 assets.dollars')).toBeFalsy()
    expect(queryByTestId('BridgeLabel')).toBeFalsy()
  })

  it('displays correctly when token is bridged', () => {
    mockTokenInfo.bridge = 'Bridge V2'
    const { getByText, getByTestId } = render(
      <Provider store={createMockStore({})}>
        <TokenBalanceItem token={mockTokenInfo} />
      </Provider>
    )

    expect(getByText('Celo Dollar')).toBeTruthy()
    expect(getByText('10.00 assets.dollars')).toBeTruthy()
    expect(getByTestId('BridgeLabel')).toBeTruthy()
  })

  it('displays correctly when the token network is provided', () => {
    const { getByText } = render(
      <Provider store={createMockStore({})}>
        <TokenBalanceItem token={mockTokenInfo} />
      </Provider>
    )

    expect(getByText('Celo Dollar')).toBeTruthy()
    expect(getByText('10.00 assets.dollars')).toBeTruthy()
  })

  it('correctly triggers optional onPress prop', () => {
    const onPress = () => {
      AppAnalytics.track(AssetsEvents.tap_asset, {
        assetType: 'token',
        tokenId: mockTokenInfo.tokenId,
        networkId: mockTokenInfo.networkId,
        address: mockTokenInfo.address,
        title: mockTokenInfo.symbol,
        description: mockTokenInfo.name,
        balanceUsd: mockTokenInfo.balance.multipliedBy(mockTokenInfo.priceUsd ?? 0).toNumber(),
      })
    }

    const { getByText } = render(
      <Provider store={createMockStore({})}>
        <TokenBalanceItem token={mockTokenInfo} onPress={onPress} />
      </Provider>
    )

    fireEvent.press(getByText('Celo Dollar'))

    expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
    expect(AppAnalytics.track).toHaveBeenCalledWith(AssetsEvents.tap_asset, {
      assetType: 'token',
      tokenId: `celo-mainnet:${mockCusdAddress}`,
      networkId: mockTokenInfo.networkId,
      address: mockTokenInfo.address,
      balanceUsd: 10,
      description: 'Celo Dollar',
      title: 'cUSD',
    })
  })

  it('shows the gold display name instead of the token name for XAUt0', () => {
    const { getByText, queryByText } = render(
      <Provider store={createMockStore({})}>
        <TokenBalanceItem
          token={{
            ...mockTokenInfo,
            tokenId: networkConfig.xaut0TokenId,
            name: 'Tether Gold',
            symbol: 'XAUt0',
          }}
        />
      </Provider>
    )
    expect(getByText('assets.gold')).toBeTruthy()
    expect(queryByText('Tether Gold')).toBeNull()
  })
})
