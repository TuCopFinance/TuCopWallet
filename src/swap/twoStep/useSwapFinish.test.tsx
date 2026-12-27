import { act, renderHook } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { twoStepRemoved, TwoStepRecord } from 'src/swap/twoStep/slice'
import { useSwapFinish } from 'src/swap/twoStep/useSwapFinish'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig', () => ({
  ...jest.requireActual('src/statsig'),
  getDynamicConfigParams: () => ({ maxSlippagePercentage: '0.3', enableAppFee: false }),
  getMultichainFeatures: () => undefined,
}))
jest.mock('src/swap/useSwapQuote', () => () => ({
  quote: null,
  refreshQuote: jest.fn(() => Promise.resolve()),
  fetchSwapQuoteError: null,
  fetchingSwapQuote: false,
}))
jest.mock('src/viem', () => ({
  ...jest.requireActual('src/viem'),
  publicClient: { celo: { readContract: jest.fn() } },
}))

const WALLET = '0x00000000000000000000000000000000000000aa'
const RECEIVED = '50000000' // 50 USDT

const record = (extra: Partial<TwoStepRecord> = {}): TwoStepRecord => ({
  id: 'swap-1',
  sellTokenId: networkConfig.usdcTokenId,
  sellAmount: '50',
  intermediateTokenId: networkConfig.usdtTokenId,
  finalTokenId: networkConfig.copmTokenId,
  nextLeg: {
    token: 'signed',
    maxSellAmount: RECEIVED,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    expectedBuyAmount: '180000000000000000000000',
  },
  status: 'awaiting_step2',
  receivedAmount: RECEIVED,
  createdAt: 1,
  ...extra,
})

const token = (tokenId: string, symbol: string, decimals: number, balance: string) => ({
  tokenId,
  networkId: networkConfig.defaultNetworkId,
  address: tokenId.split(':')[1],
  symbol,
  name: symbol,
  decimals,
  balance,
  priceUsd: '1',
  priceFetchedAt: Date.now(),
})

// The stored balance predates step 1's receipt: 0 USDT.
function render(rec: TwoStepRecord = record()) {
  const store = createMockStore({
    web3: { account: WALLET },
    twoStepSwap: { byId: { [rec.id]: rec } },
    tokens: {
      tokenBalances: {
        [networkConfig.usdtTokenId]: token(networkConfig.usdtTokenId, 'USDT', 6, '0'),
        [networkConfig.copmTokenId]: token(networkConfig.copmTokenId, 'COPm', 18, '0'),
      },
    },
  } as any)
  const hook = renderHook(() => useSwapFinish(rec.id), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
  return { store, ...hook }
}

const removed = (store: ReturnType<typeof createMockStore>) =>
  store.getActions().some((a: any) => a.type === twoStepRemoved.type)

describe('useSwapFinish', () => {
  beforeEach(() => jest.clearAllMocks())

  it('keeps the record while only the stored (old) balance says 0', async () => {
    jest.mocked(publicClient.celo.readContract).mockReturnValue(new Promise(() => undefined))
    const { store } = render()
    await act(async () => undefined)
    expect(removed(store)).toBe(false)
  })

  it('keeps the record when the chain shows the Dolares that arrived', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(RECEIVED) as any)
    const { store, result } = render()
    await act(async () => undefined)
    expect(removed(store)).toBe(false)
    expect(result.current.sellAmount.toString()).toBe('50')
  })

  it('forgets the record when the chain shows the Dolares were used elsewhere', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(0) as any)
    const { store } = render()
    await act(async () => undefined)
    expect(removed(store)).toBe(true)
  })

  it('never offers step 2 again once it was sent', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(RECEIVED) as any)
    const { result } = render(record({ step2SwapId: 'swap-2' }))
    await act(async () => undefined)
    expect(result.current.step2Sent).toBe(true)
    expect(result.current.canConfirm).toBe(false)
  })
})
