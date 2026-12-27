import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { lossMoneyLabel, lossRowLabel } from 'src/swap/ReviewDetails'
import { SWAP_LOSS_TIERS } from 'src/swap/priceLimits'
import {
  reportQuoteRefusal,
  showsPriceCost,
  swapPriceCost,
  SwapQuoteRequest,
} from 'src/swap/quoteGuards'
import { FetchQuoteResponse } from 'src/swap/types'
import { noGoodPriceText, refusalIssue } from 'src/swap/useSwapFlow'
import networkConfig from 'src/web3/networkConfig'

jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))

const address = (tokenId: string) => tokenId.split(':')[1]
const COPM = address(networkConfig.copmTokenId)
const USDT = address(networkConfig.usdtTokenId)
const USDM = address(networkConfig.usdmTokenId)
const XAUT0 = address(networkConfig.xaut0TokenId)
const WALLET = '0x0000000000000000000000000000000000000abc'

const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction

function quote({
  sell,
  buy,
  guaranteed,
  impact = null,
  fee = '0.5',
  priceImpact,
}: {
  sell: string
  buy: string
  guaranteed?: string
  impact?: string | null
  fee?: string
  priceImpact?: FetchQuoteResponse['details']['price_impact']
}): FetchQuoteResponse {
  return {
    unvalidatedSwapTransaction: {
      sellAmount: sell,
      buyAmount: buy,
      estimatedPriceImpact: impact,
      appFeePercentageIncludedInPrice: fee,
    },
    details: { guaranteedBuyAmount: guaranteed, price_impact: priceImpact },
  } as unknown as FetchQuoteResponse
}

const wei = (whole: BigNumber.Value, decimals: number) =>
  new BigNumber(whole).shiftedBy(decimals).toFixed(0)

// 400.000 Pesos are US$100 at the app's prices.
const pesosToDollars: SwapQuoteRequest = {
  walletAddress: WALLET,
  sellToken: COPM,
  buyToken: USDT,
  sellAmount: wei(400000, 18),
  priceCheck: { sellPriceUsd: 0.00025, buyPriceUsd: 1, sellDecimals: 18, buyDecimals: 6 },
}
const pesosToDollarsQuote = (guaranteedUsdt: number) =>
  quote({ sell: wei(400000, 18), buy: wei(99, 6), guaranteed: wei(guaranteedUsdt, 6) })

describe('swapPriceCost', () => {
  it('counts the cost on the guaranteed minimum, our fee in it, in Pesos', () => {
    // US$96,50 of US$100 is 3,5% with the fee; the 5% stop counts 3% without it.
    expect(swapPriceCost(pesosToDollarsQuote(96.5), pesosToDollars)).toEqual({
      percent: '3.5',
      limitPercent: '3.0',
      measured: false,
      side: 'sell',
      amount: '14000',
    })
  })

  it('rounds the percent and the money up', () => {
    // 2,56% is shown as 2,6% and COP$10.400; 2,06% without the fee as 2,1%.
    expect(swapPriceCost(pesosToDollarsQuote(97.44), pesosToDollars)).toMatchObject({
      percent: '2.6',
      limitPercent: '2.1',
      amount: '10400',
    })
  })

  it('shows the row on every priced swap, never less than our fee', () => {
    expect(SWAP_LOSS_TIERS).toEqual({ costNoticePercent: 2, acceptPercent: 5, stopPercent: 15 })
    expect(showsPriceCost(swapPriceCost(pesosToDollarsQuote(97.5), pesosToDollars))).toBe(true)
    const fair = swapPriceCost(pesosToDollarsQuote(100), pesosToDollars)
    expect(fair).toMatchObject({ percent: '0.5', amount: '2000' })
    expect(showsPriceCost(fair)).toBe(true)
    expect(showsPriceCost(null)).toBe(false)
  })

  it('uses the price impact and the minimum when a price is missing', () => {
    const toGold: SwapQuoteRequest = {
      ...pesosToDollars,
      buyToken: XAUT0,
      priceCheck: { sellPriceUsd: null, buyPriceUsd: null, sellDecimals: 18, buyDecimals: 6 },
    }
    // 0,99 x 0,97 keeps 96,03%: 3,97% lost to the price, 4,47% with the fee.
    const q = quote({ sell: wei(400000, 18), buy: '1000000', guaranteed: '990000', impact: '3' })
    expect(swapPriceCost(q, toGold)).toEqual({
      percent: '4.5',
      limitPercent: '4.0',
      measured: false,
      side: 'sell',
      amount: '18000',
    })
  })

  it('counts the loss on what is received when Pesos are bought', () => {
    const goldToPesos: SwapQuoteRequest = {
      walletAddress: WALLET,
      sellToken: XAUT0,
      buyToken: COPM,
      sellAmount: '100000',
      priceCheck: { sellPriceUsd: null, buyPriceUsd: null, sellDecimals: 6, buyDecimals: 18 },
    }
    const received = wei(390000, 18)
    const q = quote({ sell: '100000', buy: received, guaranteed: received, impact: '2.5' })
    // 2,5% to the price and 0,5% fee: 3% of a fair amount, 390.000 x 3 / 97.
    expect(swapPriceCost(q, goldToPesos)).toMatchObject({
      percent: '3.0',
      limitPercent: '2.5',
      side: 'buy',
      amount: '12062',
    })
  })

  it('shows Dolares to the cent', () => {
    const dollarsToGold: SwapQuoteRequest = {
      walletAddress: WALLET,
      sellToken: USDT,
      buyToken: XAUT0,
      sellAmount: wei(100, 6),
      priceCheck: { sellPriceUsd: 1, buyPriceUsd: null, sellDecimals: 6, buyDecimals: 6 },
    }
    const q = quote({ sell: wei(100, 6), buy: '25000', guaranteed: '25000', impact: '2.37' })
    expect(swapPriceCost(q, dollarsToGold)).toMatchObject({
      percent: '2.9',
      side: 'sell',
      amount: '2.9',
    })
  })

  it('takes the backend measure only with a named reference, on the minimum', () => {
    // total_loss_bps includes our fee. 95,8% kept on the expected amount,
    // times the 99% minimum, keeps 94,842%: 5,158% lost, 4,658% without the fee.
    const measured = quote({
      sell: wei(400000, 18),
      buy: wei(99, 6),
      guaranteed: wei(98.01, 6),
      priceImpact: { total_loss_bps: 420, reference: 'oracle' },
    })
    expect(swapPriceCost(measured, pesosToDollars)).toMatchObject({
      percent: '5.2',
      limitPercent: '4.7',
      measured: true,
    })
    const unnamed = quote({
      sell: wei(400000, 18),
      buy: wei(99, 6),
      guaranteed: wei(98.01, 6),
      priceImpact: { total_loss_bps: 420, reference: null },
    })
    expect(swapPriceCost(unnamed, pesosToDollars)).toMatchObject({
      percent: '2.0',
      limitPercent: '1.5',
      measured: false,
    })
    const none = quote({
      sell: wei(400000, 18),
      buy: wei(99, 6),
      guaranteed: wei(98.01, 6),
      priceImpact: { total_loss_bps: 420, reference: 'none' },
    })
    expect(swapPriceCost(none, pesosToDollars)).toMatchObject({ measured: false })
  })

  it('counts Dolares pairs too, and has nothing to say without any price', () => {
    const dollars: SwapQuoteRequest = {
      walletAddress: WALLET,
      sellToken: USDM,
      buyToken: USDT,
      sellAmount: wei(100, 18),
      priceCheck: { sellPriceUsd: 1, buyPriceUsd: 1, sellDecimals: 18, buyDecimals: 6 },
    }
    const q = quote({ sell: wei(100, 18), buy: wei(99, 6), guaranteed: wei(99, 6) })
    expect(swapPriceCost(q, dollars)).toMatchObject({ percent: '1.0', side: 'sell', amount: '1' })
    const blind = {
      ...pesosToDollars,
      priceCheck: { sellPriceUsd: null, buyPriceUsd: 1, sellDecimals: 18, buyDecimals: 6 },
    }
    expect(swapPriceCost(pesosToDollarsQuote(96), blind)).toBeNull()
  })
})

describe('loss labels', () => {
  const pesos = { tokenId: networkConfig.copmTokenId, symbol: 'COPm' }
  const row = (percent: string, measured?: boolean) => lossRowLabel(t, { percent, measured })
  it('shows one percent, the same that decides the limits', () => {
    expect(row('1.2', true)).toMatch(/^swapFlow\.review\.lossValue.*"percent":"1,2"/)
    expect(row('0.05', true)).toMatch(/^swapFlow\.review\.lossUnder/)
    expect(row('0', true)).toMatch(/^swapFlow\.review\.lossValue.*"percent":"0"/)
    expect(row('-0.3', true)).toMatch(/^swapFlow\.review\.lossValue.*"percent":"0"/)
    expect(row('1.2', false)).toMatch(/^swapFlow\.review\.lossAtLeast.*"percent":"1,2"/)
    // An offer is always measured.
    expect(row('8')).toMatch(/^swapFlow\.review\.lossValue.*"percent":"8,0"/)
  })
  it('says "at least" for the money until the loss is measured', () => {
    expect(lossMoneyLabel(t, { amount: '6400', measured: true }, pesos)).toMatch(/COP\$6\.400/)
    expect(lossMoneyLabel(t, { amount: '6400', measured: false }, pesos)).toContain(
      'swapFlow.review.lossAmountAtLeast'
    )
  })
})

describe('backend refusals', () => {
  const refusal = (body: object) =>
    new Error(`Failed to get swap quote: 502: ${JSON.stringify(body)}`)

  beforeEach(() => jest.mocked(captureBusinessError).mockClear())

  it('counts each price refusal once, with its reason', () => {
    reportQuoteRefusal(JSON.stringify({ reason_detail: 'loss_too_large' }), 'gold')
    reportQuoteRefusal(JSON.stringify({ reason: 'price_impact_too_high' }), 'swap')
    reportQuoteRefusal(JSON.stringify({ code: 'swap_unavailable' }), 'swap')
    const calls = jest.mocked(captureBusinessError).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0][1]).toMatchObject({
      feature: 'swap',
      action: 'price_guard',
      errorCode: 'loss_too_large',
      extra: { flow: 'gold' },
    })
    expect(calls[1][1]).toMatchObject({ errorCode: 'price_impact_too_high' })
  })

  it('refuses a loss over the stop with its own text', () => {
    const issue = refusalIssue(refusal({ reason_detail: 'loss_too_large' }), undefined, undefined)
    expect(issue).toMatchObject({ kind: 'noGoodPrice', maxAmount: null, tooLarge: 'loss' })
    expect(noGoodPriceText(t, issue!)).toBe(
      'swapFlow.amount.lossTooLarge swapFlow.amount.tryAnother'
    )
    expect(
      noGoodPriceText(t, {
        kind: 'noGoodPrice',
        maxAmount: new BigNumber(5),
        tooLarge: 'loss',
        pesos: 'tryDollars',
      })
    ).toBe('swapFlow.amount.lossTooLarge pesosUnavailable.tryDollars')
  })

  it('keeps the amount text for an amount too large', () => {
    const issue = refusalIssue(refusal({ reason_detail: 'amount_too_large' }), undefined, undefined)
    expect(noGoodPriceText(t, issue!)).toBe(
      'swapFlow.amount.tooLargeNow swapFlow.amount.tryAnother'
    )
  })

  it('never acts on a closed market', () => {
    expect(refusalIssue(refusal({ reason_detail: 'market_closed' }), undefined, undefined)).toBe(
      null
    )
  })
})
