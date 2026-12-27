import type { TFunction } from 'i18next'
import { describeGoldQuoteError } from 'src/gold/errorDisplay'

jest.mock('src/gold/useGoldQuote', () => ({
  GoldLowerAmountForFeeError: class extends Error {},
  GoldNotEnoughForFeeError: class extends Error {},
}))

const mockEnvelope = jest.fn()
jest.mock('src/swap/useSwapQuote', () => ({
  extractSquidEnvelope: (err: unknown) => mockEnvelope(err),
}))

const t = ((key: string) => key) as unknown as TFunction

describe('describeGoldQuoteError', () => {
  it('points to Dólares, not a coin ticker, when the route is unavailable', () => {
    mockEnvelope.mockReturnValue({ error: 'squid_unavailable', fallback_hint: 'USDT' })
    expect(describeGoldQuoteError(new Error('x'), t, 'buy')).toEqual({
      title: 'swapScreen.errorUnavailableFallbackUsdt.title',
      body: 'goldFlow.routeTryDollars',
    })
  })

  it('uses the generic gold copy for other errors', () => {
    mockEnvelope.mockReturnValue(null)
    expect(describeGoldQuoteError(new Error('x'), t, 'sell')).toEqual({
      title: 'goldFlow.sell.quoteErrorTitle',
      body: 'goldFlow.sell.quoteErrorDescription',
    })
  })
})
