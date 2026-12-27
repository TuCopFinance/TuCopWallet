import { GOLD_SELL_FEED_MAX_AGE_MS, pickGoldSellPriceUsd } from 'src/gold/goldSellPrice'

const now = 10_000_000

describe('pickGoldSellPriceUsd', () => {
  it('uses a fresh real feed price', () => {
    expect(
      pickGoldSellPriceUsd({
        feedPriceUsd: 4000,
        feedIsFallback: false,
        feedFetchedAt: now - 1000,
        now,
      })?.toNumber()
    ).toBe(4000)
  })

  it.each([
    ['too old', { feedFetchedAt: now - GOLD_SELL_FEED_MAX_AGE_MS - 1 }],
    ['the fixed fallback', { feedIsFallback: true }],
    ['missing', { feedPriceUsd: null }],
  ])('has no price when the feed price is %s, so the sale is entered in ounces', (_, override) => {
    expect(
      pickGoldSellPriceUsd({
        feedPriceUsd: 4000,
        feedIsFallback: false,
        feedFetchedAt: now - 1000,
        now,
        ...override,
      })
    ).toBeNull()
  })
})
