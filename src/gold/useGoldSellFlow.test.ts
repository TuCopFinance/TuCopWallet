import { renderHook, waitFor } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import { GoldNotEnoughForFeeError, useGoldQuote } from 'src/gold/useGoldQuote'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { feeCurrenciesWithPositiveBalancesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/gold/useGoldQuote', () => ({
  ...jest.requireActual('src/gold/useGoldQuote'),
  useGoldQuote: jest.fn(),
}))
jest.mock('src/tokens/selectors', () => ({
  ...jest.requireActual('src/tokens/selectors'),
  feeCurrenciesWithPositiveBalancesSelector: jest.fn(),
}))
jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useTokenInfo: () => mockPesos,
}))
jest.mock('src/lib/connectivity/useConnectivityState', () => ({
  useConnectivityState: () => ({ isConnected: true }),
}))

const mockPesos = {
  tokenId: networkConfig.copmTokenId,
  networkId: NetworkId['celo-mainnet'],
  address: '0x8a567e2ae79ca692bd748ab832081c45de4041ea',
  symbol: 'COPm',
  name: 'COPm',
  decimals: 18,
  balance: new BigNumber(0),
  priceUsd: new BigNumber(0.00025),
  lastKnownPriceUsd: new BigNumber(0.00025),
  priceFetchedAt: Date.now(),
} as TokenBalance

const shortfall = { feeCurrency: mockPesos, amount: new BigNumber(2000) }

function renderFlow() {
  const store = createMockStore({})
  return renderHook(
    () =>
      useGoldSellFlow({
        toTokenId: mockPesos.tokenId,
        xautAmount: '0.01',
        balance: new BigNumber(1),
        immediate: true,
      }),
    {
      wrapper: ({ children }: { children: React.ReactNode }) =>
        React.createElement(Provider, { store }, children),
    }
  )
}

describe('useGoldSellFlow fee notice', () => {
  const getQuote = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useGoldQuote).mockReturnValue({ getQuote } as any)
    getQuote.mockRejectedValue(new GoldNotEnoughForFeeError(shortfall))
  })

  it('quotes without a fee coin and passes on how much is missing', async () => {
    jest.mocked(feeCurrenciesWithPositiveBalancesSelector).mockReturnValue([])
    const { result } = renderFlow()
    await waitFor(() => expect(result.current.issue?.kind).toBe('feeMissing'))
    expect(getQuote).toHaveBeenCalledTimes(1)
    expect(result.current.issue).toEqual({ kind: 'feeMissing', feeTokens: [], shortfall })
  })

  it('names the fee coins the person holds', async () => {
    jest.mocked(feeCurrenciesWithPositiveBalancesSelector).mockReturnValue([mockPesos])
    const { result } = renderFlow()
    await waitFor(() => expect(result.current.issue?.kind).toBe('feeMissing'))
    expect(result.current.issue).toEqual({ kind: 'feeMissing', feeTokens: ['COPm'], shortfall })
  })
})
