import { act, renderHook } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { twoStepRemoved, TwoStepRecord } from 'src/swap/twoStep/slice'
import { RECHECK_MS, useSwapFinish } from 'src/swap/twoStep/useSwapFinish'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig', () => ({
  ...jest.requireActual('src/statsig'),
  getDynamicConfigParams: () => ({ maxSlippagePercentage: '0.3', enableAppFee: false }),
  getMultichainFeatures: () => undefined,
}))
const mockQuoteError: { current: Error | null } = { current: null }
jest.mock('src/swap/useSwapQuote', () => () => ({
  quote: null,
  refreshQuote: jest.fn(() => Promise.resolve()),
  fetchSwapQuoteError: mockQuoteError.current,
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
function render(rec: TwoStepRecord = record(), inFlight: Record<string, unknown> = {}) {
  const store = createMockStore({
    web3: { account: WALLET },
    transactionInFlight: { byFlow: inFlight },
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
  beforeEach(() => {
    jest.clearAllMocks()
    mockQuoteError.current = null
  })

  it('says a loss over 15% when the backend refuses with loss_too_large', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(RECEIVED) as any)
    mockQuoteError.current = new Error(
      'Failed to fetch swap quote: {"reason":"price_impact_too_high","reason_detail":"loss_too_large"}'
    )
    const { result } = render()
    await act(async () => undefined)
    expect(result.current.issue).toEqual({ kind: 'refused' })
  })

  it('says it is unavailable when the balance read fails, and Reintentar reads it again', async () => {
    jest
      .mocked(publicClient.celo.readContract)
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(BigInt(RECEIVED) as any)
    const { result } = render()
    await act(async () => undefined)
    expect(result.current.issue).toEqual({ kind: 'unavailable' })
    await act(async () => {
      result.current.refresh()
    })
    await act(async () => undefined)
    expect(publicClient.celo.readContract).toHaveBeenCalledTimes(2)
    expect(result.current.issue).toBeNull()
  })

  it('takes the in-flight hash of a sent step 2 that has none saved', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(RECEIVED) as any)
    const hash = '0x3333333333333333333333333333333333333333333333333333333333333333'
    const { result } = render(record({ step2SwapId: 'swap-2' }), {
      'swap-swap-2': { flowId: 'swap-swap-2', pollContext: { hash } },
    })
    await act(async () => undefined)
    expect(result.current.step2Hash).toBe(hash)
  })

  it('offers a retry when the quote fails for another reason', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(RECEIVED) as any)
    mockQuoteError.current = new Error('Network request failed')
    const { result } = render()
    await act(async () => undefined)
    expect(result.current.issue).toEqual({ kind: 'unavailable' })
  })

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

  it('forgets the record only when two chain reads show the Dolares were used elsewhere', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(0) as any)
    const { store } = render()
    await act(async () => undefined)
    expect(removed(store)).toBe(false)
    await act(async () => {
      jest.advanceTimersByTime(RECHECK_MS)
    })
    await act(async () => undefined)
    expect(removed(store)).toBe(true)
  })

  it('keeps the record when the second read shows the Dolares (a node a block behind)', async () => {
    jest
      .mocked(publicClient.celo.readContract)
      .mockResolvedValueOnce(BigInt(0) as any)
      .mockResolvedValueOnce(BigInt(RECEIVED) as any)
    const { store } = render()
    await act(async () => undefined)
    await act(async () => {
      jest.advanceTimersByTime(RECHECK_MS)
    })
    await act(async () => undefined)
    expect(removed(store)).toBe(false)
  })

  it('never offers step 2 again once it was sent', async () => {
    jest.mocked(publicClient.celo.readContract).mockResolvedValue(BigInt(RECEIVED) as any)
    const { result } = render(record({ step2SwapId: 'swap-2' }))
    await act(async () => undefined)
    expect(result.current.step2Sent).toBe(true)
    expect(result.current.canConfirm).toBe(false)
  })
})
