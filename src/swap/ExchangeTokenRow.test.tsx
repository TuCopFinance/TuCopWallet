import BigNumber from 'bignumber.js'
import { render } from '@testing-library/react-native'
import * as React from 'react'
import { StyleSheet } from 'react-native'
import { Provider } from 'react-redux'
import { ExchangeTokenRow } from 'src/swap/ExchangeTokenSheet'
import { TokenBalance } from 'src/tokens/slice'
import { createMockStore } from 'test/utils'

const token = {
  tokenId: 'celo-mainnet:0x8a567e2ae79ca692bd748ab832081c45de4041ea',
  networkId: 'celo-mainnet',
  address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
  symbol: 'COPm',
  name: 'Colombian Peso',
  decimals: 18,
  balance: new BigNumber(500000),
  priceUsd: null,
  lastKnownPriceUsd: null,
} as unknown as TokenBalance

describe('ExchangeTokenRow', () => {
  it('never cuts the currency name and lets the balance wrap under it', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore()}>
        <ExchangeTokenRow token={token} sub="Disponible" testID="row" boxed />
      </Provider>
    )
    const name = getByTestId('row/Name')
    expect(name.props.numberOfLines).toBeUndefined()
    expect(StyleSheet.flatten(name.props.style)).toMatchObject({ flexShrink: 0 })
    const row = name.parent?.parent
    expect(StyleSheet.flatten(row?.props.style)).toMatchObject({ flexWrap: 'wrap' })
    expect(getByTestId('row/Balance')).toBeTruthy()
  })
})
