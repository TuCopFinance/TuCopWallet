import { act, renderHook } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import {
  SwapLossNeedsAcceptanceError,
  lossOffer,
  offerAtQuoteCost,
  quoteRefusalDetail,
  swapPriceCost,
} from 'src/swap/quoteGuards'
import * as swapQuoteRequest from 'src/swap/swapQuoteRequest'
import { useLossAcceptance } from 'src/swap/useLossAcceptance'
import { lossToAccept } from 'src/swap/useSwapFlow'
import networkConfig from 'src/web3/networkConfig'

const copm = { tokenId: networkConfig.copmTokenId, decimals: 18 }
const usdt = { tokenId: networkConfig.usdtTokenId, decimals: 6 }
const usdc = { tokenId: networkConfig.usdcTokenId, decimals: 6 }

function refusal(priceImpact: Record<string, unknown> | null, detail = 'amount_too_large') {
  return new Error(
    `Failed to fetch quote: 502 ${JSON.stringify({
      code: 'swap_unavailable',
      reason: 'price_impact_too_high',
      reason_detail: detail,
      price_impact: priceImpact,
    })}`
  )
}

const measured = (bps: number | null, extra: Record<string, unknown> = {}) =>
  refusal({ total_loss_bps: bps, reference: 'oracle', guaranteed_buy_amount: '45000000', ...extra })

describe('lossOffer', () => {
  const sell = new BigNumber(200000)

  it('offers only over 5% and up to 15% of measured total', () => {
    expect(lossOffer(measured(500), copm, usdt, sell, 0)).toBeNull()
    expect(lossOffer(measured(501), copm, usdt, sell, 0)?.totalBps).toBe(510)
    expect(lossOffer(measured(1500), copm, usdt, sell, 0)?.totalBps).toBe(1500)
    expect(lossOffer(measured(1501), copm, usdt, sell, 0)).toBeNull()
  })

  it('counts the money on the Pesos side, rounded up, our fee in it', () => {
    expect(lossOffer(measured(900), copm, usdt, sell, 0)).toEqual({
      totalBps: 900,
      percent: '9.0',
      side: 'sell',
      amount: '18000',
      receive: '45',
    })
    // Buying Pesos: what is lost against the minimum, 45 x 9 / 91.
    const buyPesos = refusal({
      total_loss_bps: 900,
      reference: 'oracle',
      guaranteed_buy_amount: new BigNumber(182000).shiftedBy(18).toFixed(),
    })
    expect(lossOffer(buyPesos, usdt, copm, new BigNumber(50), 0)).toMatchObject({
      side: 'buy',
      amount: '18000',
    })
  })

  it('rounds the percent up to one decimal', () => {
    expect(lossOffer(measured(612.4), copm, usdt, sell, 0)).toMatchObject({
      totalBps: 620,
      percent: '6.2',
    })
  })

  it('offers nothing when the total is not measured against a named reference', () => {
    expect(lossOffer(measured(null), copm, usdt, sell, 0)).toBeNull()
    expect(lossOffer(measured(900, { reference: 'none' }), copm, usdt, sell, 0)).toBeNull()
    expect(lossOffer(measured(900, { reference: null }), copm, usdt, sell, 0)).toBeNull()
    expect(lossOffer(refusal(null), copm, usdt, sell, 0)).toBeNull()
  })

  it('offers nothing over 15% measured, for dollar pairs or for other refusals', () => {
    expect(lossOffer(measured(900), copm, usdt, sell, 0)).not.toBeNull()
    expect(
      lossOffer(
        refusal({ total_loss_bps: 900, reference: 'oracle' }, 'loss_too_large'),
        copm,
        usdt,
        sell,
        0
      )
    ).toBeNull()
    expect(lossOffer(measured(900), usdc, usdt, new BigNumber(50), 0)).toBeNull()
    expect(lossOffer(new Error('Failed to fetch quote: 504'), copm, usdt, sell, 0)).toBeNull()
  })

  it('shows the loss on the guaranteed minimum, taking the slippage in full', () => {
    // 9% total, 1% slippage: 1 - 0.91 x 0.99 = 9.91%, shown 10.0%.
    expect(lossOffer(measured(900), copm, usdt, sell, '1')).toMatchObject({
      totalBps: 1000,
      percent: '10.0',
      amount: '20000',
    })
  })

  it('offers nothing when the shown loss passes 15%', () => {
    expect(lossOffer(measured(1400), copm, usdt, sell, '1')?.percent).toBe('14.9')
    expect(lossOffer(measured(1450), copm, usdt, sell, '1')).toBeNull()
  })

  it('takes the cost row figure on a measured quote', () => {
    const offer = lossOffer(measured(900), copm, usdt, sell, '1')!
    const row = {
      percent: '9.6',
      limitPercent: '9.1',
      measured: true,
      side: 'sell' as const,
      amount: '19200',
    }
    expect(offerAtQuoteCost(offer, row)).toMatchObject({
      totalBps: 960,
      percent: '9.6',
      amount: '19200',
    })
    expect(offerAtQuoteCost(offer, { ...row, measured: false })).toBe(offer)
    expect(offerAtQuoteCost(offer, null)).toBe(offer)
  })

  it('reads the refusal under details too', () => {
    const nested = new Error(
      `Failed to fetch quote: 502 ${JSON.stringify({
        details: {
          reason_detail: 'amount_too_large',
          price_impact: {
            total_loss_bps: 900,
            reference: 'oracle',
            guaranteed_buy_amount: '45000000',
          },
        },
      })}`
    )
    expect(lossOffer(nested, copm, usdt, sell, 0)?.totalBps).toBe(900)
  })

  it('offers nothing on a build pointed at the Railway backend', () => {
    const spy = jest.spyOn(swapQuoteRequest, 'canSendAcceptedLoss').mockReturnValue(false)
    expect(lossOffer(measured(900), copm, usdt, sell, 0)).toBeNull()
    spy.mockRestore()
  })

  it('treats a 400 for the new parameter as a plain refusal', () => {
    const unknown = new Error(
      'Failed to fetch quote: 400 {"error":"unknown param acceptedImpactBps"}'
    )
    expect(lossOffer(unknown, copm, usdt, sell, 0)).toBeNull()
  })
})

describe('the cost row without a measured total', () => {
  it('stays "at least" in 2-5% with a null total', () => {
    const cost = swapPriceCost(
      {
        unvalidatedSwapTransaction: {
          buyAmount: '100000000',
          sellAmount: '1',
          estimatedPriceImpact: '3.5',
        },
        details: {
          guaranteedBuyAmount: '100000000',
          price_impact: { total_loss_bps: null, reference: null },
        },
      } as any,
      {
        walletAddress: '0x0000000000000000000000000000000000000001',
        sellToken: networkConfig.copmTokenId.split(':')[1],
        buyToken: networkConfig.usdtTokenId.split(':')[1],
        sellAmount: new BigNumber(400000).shiftedBy(18).toFixed(),
        priceCheck: { sellPriceUsd: null, buyPriceUsd: null, sellDecimals: 18, buyDecimals: 6 },
      }
    )
    expect(cost).toMatchObject({ measured: false })
  })
})

describe('useLossAcceptance', () => {
  const offer = (totalBps: number) => ({
    totalBps,
    percent: (totalBps / 100).toFixed(1),
    side: 'sell' as const,
    amount: '18000',
    receive: null,
  })

  it('starts unticked and ticks only on accept', async () => {
    const first = new Error('a')
    const { result } = renderHook(() => useLossAcceptance('k', offer(900), first))
    expect(result.current.accepted).toBeNull()
    await act(async () => result.current.accept(offer(900)))
    expect(result.current.accepted?.totalBps).toBe(900)
    await act(async () => result.current.unaccept())
    expect(result.current.accepted).toBeNull()
  })

  it('unticks on a worse refusal and says the price changed', async () => {
    const { result, rerender } = renderHook(
      ({ o, source }: { o: ReturnType<typeof offer> | null; source: unknown }) =>
        useLossAcceptance('k', o, source),
      {
        initialProps: {
          o: offer(900) as ReturnType<typeof offer> | null,
          source: new Error('a') as unknown,
        },
      }
    )
    await act(async () => result.current.accept(offer(900)))
    rerender({ o: null, source: undefined })
    expect(result.current.accepted?.totalBps).toBe(900)
    rerender({ o: offer(1100), source: new Error('b') })
    expect(result.current.accepted).toBeNull()
    expect(result.current.changed).toBe(true)
  })

  it('forgets the acceptance when the amount or pair changes', async () => {
    const source = new Error('a')
    const { result, rerender } = renderHook(
      ({ key }) => useLossAcceptance(key, offer(900), source),
      {
        initialProps: { key: 'a' },
      }
    )
    await act(async () => result.current.accept(offer(900)))
    rerender({ key: 'b' })
    expect(result.current.accepted).toBeNull()
    expect(result.current.changed).toBe(false)
  })

  it('starts unticked again on a resumed review', async () => {
    const source = new Error('a')
    const first = renderHook(() => useLossAcceptance('k', offer(900), source))
    await act(async () => first.result.current.accept(offer(900)))
    first.unmount()
    const second = renderHook(() => useLossAcceptance('k', offer(900), source))
    expect(second.result.current.accepted).toBeNull()
  })
})

describe('lossOffer from a served quote', () => {
  it('reads the offer of a served quote whose row is over 5%', () => {
    const offer = {
      totalBps: 480,
      percent: '5.8',
      side: 'sell' as const,
      amount: '5800',
      receive: '23.5',
    }
    const error = new SwapLossNeedsAcceptanceError(offer, 'squid')
    jest.spyOn(swapQuoteRequest, 'canSendAcceptedLoss').mockReturnValue(true)
    expect(lossOffer(error, copm, usdt, new BigNumber(100000), 1)).toBe(offer)
    expect(quoteRefusalDetail(error)).toBe('amount_too_large')
    expect(quoteRefusalDetail(new SwapLossNeedsAcceptanceError(null, 'squid'))).toBe(
      'loss_too_large'
    )
  })
})

describe('a worse price after accepting', () => {
  it('unticks the checkbox and marks the offer as changed', async () => {
    const first = {
      totalBps: 960,
      percent: '9.6',
      side: 'sell' as const,
      amount: '1',
      receive: null,
    }
    const worse = { ...first, totalBps: 980, percent: '9.8' }
    const errorA = new SwapLossNeedsAcceptanceError(first, 'squid')
    const errorB = new SwapLossNeedsAcceptanceError(worse, 'squid')
    const { result, rerender } = renderHook(
      ({ offer, source }) => useLossAcceptance('k', offer, source),
      { initialProps: { offer: first as typeof first | null, source: errorA as unknown } }
    )
    await act(async () => result.current.accept(first))
    rerender({ offer: null, source: null })
    expect(result.current.accepted).toBe(first)
    rerender({ offer: worse, source: errorB })
    expect(result.current.accepted).toBeNull()
    expect(result.current.changed).toBe(true)
  })
})

describe('lossToAccept', () => {
  const accepted = {
    totalBps: 900,
    percent: '9.0',
    side: 'sell' as const,
    amount: '1',
    receive: null,
  }

  it('drops the notice and checkbox once the row is back at 5% or less', () => {
    const cost = (percent: string) => ({
      percent,
      limitPercent: percent,
      measured: true,
      side: 'sell' as const,
      amount: '1',
    })
    expect(lossToAccept(null, accepted, cost('4.8'))).toBeNull()
    expect(lossToAccept(null, accepted, cost('5.0'))).toBeNull()
    expect(lossToAccept(null, accepted, cost('5.1'))).toBe(accepted)
    expect(lossToAccept(null, accepted, null)).toBe(accepted)
    expect(lossToAccept(null, null, cost('9.0'))).toBeNull()
  })
})
