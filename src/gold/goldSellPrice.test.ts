import BigNumber from 'bignumber.js'
import { GOLD_SELL_FEED_MAX_AGE_MS, pickGoldSellPriceUsd } from 'src/gold/goldSellPrice'

const now = 10_000_000
const tokenList = new BigNumber(3900)

describe('pickGoldSellPriceUsd', () => {
  it('uses a fresh real feed price', () => {
    expect(
      pickGoldSellPriceUsd({
        feedPriceUsd: 4000,
        feedIsFallback: false,
        feedFetchedAt: now - 1000,
        tokenListPriceUsd: tokenList,
        now,
      })?.toNumber()
    ).toBe(4000)
  })

  it.each([
    ['too old', { feedFetchedAt: now - GOLD_SELL_FEED_MAX_AGE_MS - 1 }],
    ['the fixed fallback', { feedIsFallback: true }],
    ['missing', { feedPriceUsd: null }],
  ])('uses the token list price when the feed price is %s', (_, override) => {
    expect(
      pickGoldSellPriceUsd({
        feedPriceUsd: 4000,
        feedIsFallback: false,
        feedFetchedAt: now - 1000,
        tokenListPriceUsd: tokenList,
        now,
        ...override,
      })?.toNumber()
    ).toBe(3900)
  })

  it('has no price when neither source has a real one, so pesos cannot be converted', () => {
    expect(
      pickGoldSellPriceUsd({
        feedPriceUsd: null,
        feedIsFallback: false,
        feedFetchedAt: null,
        tokenListPriceUsd: null,
        now,
      })
    ).toBeNull()
  })
})
