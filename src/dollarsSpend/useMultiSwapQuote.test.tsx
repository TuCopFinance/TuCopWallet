import { act, renderHook, waitFor } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import { useMultiSwapQuote } from 'src/dollarsSpend/useMultiSwapQuote'
import { isNoGoodPriceError, SwapLossNeedsAcceptanceError } from 'src/swap/quoteGuards'
import { SpendStep } from 'src/dollarsSpend/types'
import { MULTI_SWAP_SLIPPAGE_PERCENTAGE, SWAP_PRICE_LIMITS } from 'src/swap/priceLimits'
import { createMockStore } from 'test/utils'

jest.mock('src/swap/useSwapQuote', () => ({
  ...jest.requireActual('src/swap/useSwapQuote'),
  fetchSwapQuote: jest.fn(),
}))

jest.mock('src/dollarsSpend/batchQuote', () => ({ dollarsSpendBatchPlan: jest.fn() }))

const { fetchSwapQuote } = jest.requireMock('src/swap/useSwapQuote')
const { dollarsSpendBatchPlan } = jest.requireMock('src/dollarsSpend/batchQuote')

const stepUsat: SpendStep = {
  tokenId: 'celo-mainnet:usat',
  symbol: 'USAT',
  amountUsd: new BigNumber(30),
  amountTokenWhole: new BigNumber(30),
  decimals: 6,
}
const stepUsdm: SpendStep = {
  tokenId: 'celo-mainnet:usdm',
  symbol: 'USDm',
  amountUsd: new BigNumber(50),
  amountTokenWhole: new BigNumber(50),
  decimals: 18,
}

const renderWithStore = <T,>(hook: () => T) => {
  const store = createMockStore({
    web3: { account: '0x0000000000000000000000000000000000000001' },
  })
  return renderHook(hook, {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
}

// Tests pass `toTokenDecimals=0` so the wei->whole shift inside the hook is a
// no-op. That keeps the aggregation assertions readable (we don't have to
// pre-shift every mocked buyAmount); a dedicated test below covers the shift.
describe('useMultiSwapQuote', () => {
  beforeEach(() => {
    fetchSwapQuote.mockReset()
    dollarsSpendBatchPlan.mockReset()
    dollarsSpendBatchPlan.mockResolvedValue('none')
  })

  const quoteOk = async (args: { fromTokenId: string }) => ({
    fromTokenId: args.fromTokenId,
    swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(120_000) },
    price: '4000',
  })

  it('asks the batch quote the saga will sign for a wallet that runs one batch', async () => {
    dollarsSpendBatchPlan.mockResolvedValue('ready')
    fetchSwapQuote.mockImplementation(quoteOk)
    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(fetchSwapQuote).toHaveBeenCalledTimes(2)
    // saga7702 signs each leg with these.
    for (const [args] of fetchSwapQuote.mock.calls) {
      expect(args).toEqual(
        expect.objectContaining({
          atomicBatch: true,
          slippagePercentage: MULTI_SWAP_SLIPPAGE_PERCENTAGE,
          maxSlippagePercent: SWAP_PRICE_LIMITS.maxMultiLegSlippagePercent,
          shownCostDecides: true,
        })
      )
      expect(args.acceptedLossBps).toBeUndefined()
    }
  })

  it('asks a batch quote priced as activated for a wallet the saga will activate', async () => {
    dollarsSpendBatchPlan.mockResolvedValue('activate')
    fetchSwapQuote.mockImplementation(quoteOk)
    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(fetchSwapQuote).toHaveBeenCalledTimes(2)
    for (const [args] of fetchSwapQuote.mock.calls) {
      expect(args.atomicBatch).toBe(true)
      expect(args.activateFirst).toBe(true)
    }
  })

  it('asks without atomicBatch for a wallet that takes the leg loop', async () => {
    fetchSwapQuote.mockImplementation(quoteOk)
    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(fetchSwapQuote).toHaveBeenCalledTimes(2)
    for (const [args] of fetchSwapQuote.mock.calls) {
      expect(args.atomicBatch).toBe(false)
      expect(args.activateFirst).toBe(false)
      expect(args.slippagePercentage).toBe(MULTI_SWAP_SLIPPAGE_PERCENTAGE)
    }
  })

  it('asks nothing until the wallet check answers', async () => {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    dollarsSpendBatchPlan.mockImplementation(() => new Promise(() => {}))
    fetchSwapQuote.mockImplementation(quoteOk)
    jest.useFakeTimers()
    try {
      const { result } = renderWithStore(() =>
        useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
      )
      await act(async () => {
        jest.advanceTimersByTime(2_000)
      })
      expect(fetchSwapQuote).not.toHaveBeenCalled()
      expect(result.current.loading).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  it('neither batches nor activates when the wallet check fails', async () => {
    dollarsSpendBatchPlan.mockRejectedValue(new Error('rpc down'))
    fetchSwapQuote.mockImplementation(quoteOk)
    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(fetchSwapQuote).toHaveBeenCalled()
    for (const [args] of fetchSwapQuote.mock.calls) {
      expect(args.atomicBatch).toBe(false)
      expect(args.activateFirst).toBe(false)
    }
  })

  it('asks for every quote on a Saturday too', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-26T15:00:00Z'), advanceTimers: true })
    try {
      fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => ({
        fromTokenId: args.fromTokenId,
        swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(120_000) },
        price: '4000',
      }))
      const { result } = renderWithStore(() =>
        useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
      )
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(fetchSwapQuote).toHaveBeenCalledTimes(2)
      expect(result.current.perStepQuotes).toHaveLength(2)
      // Every leg stops on the loss it shows, measured at the signing slippage.
      for (const [args] of fetchSwapQuote.mock.calls) {
        expect(args.shownCostDecides).toBe(true)
        expect(args.slippagePercentage).toBe(MULTI_SWAP_SLIPPAGE_PERCENTAGE)
        expect(args.slippagePercentage).toBe('1.5')
        expect(args.maxSlippagePercent).toBe(SWAP_PRICE_LIMITS.maxMultiLegSlippagePercent)
      }
    } finally {
      jest.useRealTimers()
    }
  })

  it('returns loading=true while quotes are fetching', () => {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    fetchSwapQuote.mockImplementation(() => new Promise(() => {}))
    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    expect(result.current.loading).toBe(true)
  })

  it('aggregates totalInUsd and totalOutToken when all quotes resolve', async () => {
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => {
      const out = args.fromTokenId.includes('usdm') ? 204_000 : 122_400
      return {
        fromTokenId: args.fromTokenId,
        swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(out) },
        price: String(out / 30),
      }
    })

    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.totalInUsd.toString()).toBe('80')
    expect(result.current.totalOutToken.toString()).toBe('326400')
    expect(result.current.perStepQuotes).toHaveLength(2)
    expect(result.current.error).toBeUndefined()
  })

  it('gives one cost row summed from every leg', async () => {
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => {
      const usdm = args.fromTokenId.includes('usdm')
      return {
        fromTokenId: args.fromTokenId,
        swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(120_000) },
        price: '4000',
        priceCost: {
          percent: usdm ? '2.0' : '1.0',
          limitPercent: usdm ? '1.4' : '0.4',
          measured: true,
          side: 'buy',
          amount: usdm ? '4100' : '1200',
        },
      }
    })
    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.priceCost).toEqual({
      percent: '1.7',
      limitPercent: '1.1',
      measured: true,
      side: 'buy',
      amount: '5300',
    })
  })

  it('gives no cost row when one leg cannot tell its cost', async () => {
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => ({
      fromTokenId: args.fromTokenId,
      swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(120_000) },
      price: '4000',
      priceCost: args.fromTokenId.includes('usdm')
        ? null
        : { percent: '1.0', limitPercent: '0.4', measured: true, side: 'buy', amount: '1200' },
    }))
    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.perStepQuotes).toHaveLength(2)
    expect(result.current.priceCost).toBeNull()
  })

  it('fails the whole plan when one part has no quote (no partial total)', async () => {
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => {
      if (args.fromTokenId.includes('usdm')) {
        throw new Error('Squid 500')
      }
      return {
        fromTokenId: args.fromTokenId,
        swapAmount: { FROM: new BigNumber(30), TO: new BigNumber(122_400) },
      }
    })

    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.perStepQuotes).toHaveLength(0)
    expect(result.current.totalOutToken.toString()).toBe('0')
    expect(result.current.unquotedUsd.toString()).toBe(stepUsdm.amountUsd.toString())
    expect(result.current.error?.message).toContain('Squid 500')
  })

  it.each([
    ['times out', new Error('Swap quote timed out after 15000ms')],
    [
      'is aborted without the screen asking',
      Object.assign(new Error('Aborted'), { name: 'AbortError' }),
    ],
  ])('fails the whole plan when one part %s and the other is fine', async (_, partError) => {
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => {
      if (args.fromTokenId.includes('usat')) throw partError
      return {
        fromTokenId: args.fromTokenId,
        swapAmount: { FROM: new BigNumber(50), TO: new BigNumber(73_201) },
      }
    })

    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.perStepQuotes).toHaveLength(0)
    expect(result.current.totalOutToken.toString()).toBe('0')
    expect(result.current.unquotedUsd.toString()).toBe(stepUsat.amountUsd.toString())
    expect(result.current.error).toBeInstanceOf(Error)
  })

  it.each([
    ['Cambiar to Pesos', 'celo-mainnet:copm'],
    ['Comprar oro', 'celo-mainnet:xaut0'],
  ])('%s: one part refused for price, the other fine, says no good price', async (_, toId) => {
    const refusal = new Error(
      'SWAP_UPSTREAM_TRANSIENT:502:{"code":"swap_unavailable","reason":"price_impact_too_high"}'
    )
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => {
      if (args.fromTokenId.includes('usat')) throw refusal
      return {
        fromTokenId: args.fromTokenId,
        swapAmount: { FROM: new BigNumber(50), TO: new BigNumber(73_201) },
      }
    })

    const { result } = renderWithStore(() => useMultiSwapQuote([stepUsat, stepUsdm], toId, 0))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.perStepQuotes).toHaveLength(0)
    expect(result.current.totalOutToken.toString()).toBe('0')
    expect(result.current.unquotedUsd.toString()).toBe(stepUsat.amountUsd.toString())
    expect(result.current.error).toBe(refusal)
    expect(isNoGoodPriceError(result.current.error)).toBe(true)
  })

  it('refuses the whole plan when one leg shows a loss over 5%', async () => {
    // No checkbox in the multi-coin flow: the offer is a plain refusal.
    const refusal = new SwapLossNeedsAcceptanceError(
      { totalBps: 640, percent: '6.4', side: 'sell', amount: '1.92', receive: null },
      'squid'
    )
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => {
      if (args.fromTokenId.includes('usat')) throw refusal
      return {
        fromTokenId: args.fromTokenId,
        swapAmount: { FROM: new BigNumber(50), TO: new BigNumber(73_201) },
      }
    })

    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.perStepQuotes).toHaveLength(0)
    expect(result.current.error).toBe(refusal)
    expect(isNoGoodPriceError(result.current.error)).toBe(true)
  })

  it('surfaces the error only when all quote fetches fail', async () => {
    fetchSwapQuote.mockRejectedValue(new Error('Squid 500'))

    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 0)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.totalOutToken.toString()).toBe('0')
    expect(result.current.unquotedUsd.toString()).toBe(
      stepUsat.amountUsd.plus(stepUsdm.amountUsd).toString()
    )
    expect(result.current.error?.message).toContain('Squid 500')
  })

  it('returns zero totals and no quotes when steps is empty', async () => {
    const { result } = renderWithStore(() => useMultiSwapQuote([], 'celo-mainnet:copm', 0))
    expect(result.current.loading).toBe(false)
    expect(result.current.totalInUsd.toString()).toBe('0')
    expect(result.current.totalOutToken.toString()).toBe('0')
    expect(result.current.perStepQuotes).toEqual([])
  })

  it('shifts wei buyAmount back to whole units using toTokenDecimals', async () => {
    // Mock returns 1e18 wei (= 1 COPm whole at 18 decimals) per step.
    fetchSwapQuote.mockImplementation(async (args: { fromTokenId: string }) => ({
      fromTokenId: args.fromTokenId,
      swapAmount: { FROM: new BigNumber(30), TO: new BigNumber('1000000000000000000') },
      price: '1',
    }))

    const { result } = renderWithStore(() =>
      useMultiSwapQuote([stepUsat, stepUsdm], 'celo-mainnet:copm', 18)
    )
    await waitFor(() => expect(result.current.loading).toBe(false))
    // 2 steps * 1 whole each = 2 whole units, not 2e18 wei.
    expect(result.current.totalOutToken.toString()).toBe('2')
  })
})
