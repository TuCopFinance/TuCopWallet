import BigNumber from 'bignumber.js'
import { useMemo } from 'react'
import {
  goldPriceFetchedAtSelector,
  goldPriceIsDegradedSelector,
  goldPriceIsFallbackSelector,
  goldPriceUsdSelector,
  xaut0TokenSelector,
} from 'src/gold/selectors'
import { useSelector } from 'src/redux/hooks'
import { TokenBalance } from 'src/tokens/slice'

// A feed price older than this is kept for display only, never to turn pesos into ounces.
export const GOLD_SELL_FEED_MAX_AGE_MS = 15 * 60 * 1000

export function pickGoldSellPriceUsd({
  feedPriceUsd,
  feedIsFallback,
  feedFetchedAt,
  now = Date.now(),
}: {
  feedPriceUsd: number | null
  feedIsFallback: boolean
  feedFetchedAt: number | null
  now?: number
}): BigNumber | null {
  const feedIsFresh =
    !!feedPriceUsd &&
    !feedIsFallback &&
    !!feedFetchedAt &&
    now - feedFetchedAt <= GOLD_SELL_FEED_MAX_AGE_MS
  return feedIsFresh ? new BigNumber(feedPriceUsd) : null
}

/**
 * The gold token the Vender oro steps convert with: the gold price feed (same as
 * Inicio, Invertir and Oro) when it is fresh and real, else no price, and the
 * amount is entered in ounces. Steps 2 and 3 pass the price step 1 used, so all
 * three agree until the quote takes over.
 */
// True when the last real feed price exists but is too old to convert with,
// as opposed to no real price at all.
export function useGoldSellPriceIsOld(): boolean {
  const feedPriceUsd = useSelector(goldPriceUsdSelector)
  const feedIsFallback = useSelector(goldPriceIsFallbackSelector)
  const feedIsDegraded = useSelector(goldPriceIsDegradedSelector)
  const feedFetchedAt = useSelector(goldPriceFetchedAtSelector)
  const usable = pickGoldSellPriceUsd({
    feedPriceUsd,
    feedIsFallback: feedIsFallback || feedIsDegraded,
    feedFetchedAt,
  })
  return !usable && !!feedPriceUsd && feedPriceUsd > 0 && !feedIsFallback
}

export function useGoldSellToken(stepOnePriceUsd?: string): TokenBalance {
  const xaut0Token = useSelector(xaut0TokenSelector)
  const feedPriceUsd = useSelector(goldPriceUsdSelector)
  const feedIsFallback = useSelector(goldPriceIsFallbackSelector)
  const feedIsDegraded = useSelector(goldPriceIsDegradedSelector)
  const feedFetchedAt = useSelector(goldPriceFetchedAtSelector)

  return useMemo(() => {
    const priceUsd = stepOnePriceUsd
      ? new BigNumber(stepOnePriceUsd)
      : pickGoldSellPriceUsd({
          feedPriceUsd,
          feedIsFallback: feedIsFallback || feedIsDegraded,
          feedFetchedAt,
        })
    return { ...xaut0Token, priceUsd, lastKnownPriceUsd: priceUsd }
  }, [xaut0Token, feedPriceUsd, feedIsFallback, feedIsDegraded, feedFetchedAt, stepOnePriceUsd])
}
