import {
  isRampPriceRefusal,
  rampPriceRefusal,
  rampPriceRefusalText,
} from 'src/bridgeramp/priceRefusal'
import { SwapQuoteGuardError } from 'src/swap/quoteGuards'

const t = ((key: string) => key) as any

describe('rampPriceRefusal', () => {
  it('reads the backend reason first', () => {
    expect(rampPriceRefusal(new Error('{"reason_detail":"amount_too_large"}'))).toBe('too_large')
    expect(rampPriceRefusal(new Error('{"reason_detail":"loss_too_large"}'))).toBe('loss_too_large')
    expect(rampPriceRefusal(new SwapQuoteGuardError('price_too_far', 'squid'))).toBe(
      'no_good_price'
    )
  })

  it('is not a price refusal when the backend had no price or every provider failed', () => {
    for (const detail of ['no_price', 'provider_failure']) {
      const error = new Error(`{"reason_detail":"${detail}"}`)
      expect(rampPriceRefusal(error)).toBeNull()
      expect(isRampPriceRefusal(error)).toBe(false)
    }
    expect(isRampPriceRefusal(new Error('network'))).toBe(false)
  })

  it('keeps an unverifiable price a refusal', () => {
    expect(isRampPriceRefusal(new SwapQuoteGuardError('price_unverifiable', 'squid'))).toBe(true)
  })

  it('asks for another amount unless a real one is offered, and names Dolares only when asked', () => {
    expect(rampPriceRefusalText(t, 'too_large')).toBe(
      'swapFlow.amount.tooLargeNow swapFlow.amount.tryAnother'
    )
    expect(rampPriceRefusalText(t, 'loss_too_large', { hasTryUpTo: true })).toBe(
      'swapFlow.amount.lossTooLarge'
    )
    expect(rampPriceRefusalText(t, 'no_good_price', { tryDollars: true })).toBe(
      'swapFlow.amount.noGoodPrice pesosUnavailable.tryDollars'
    )
  })
})
