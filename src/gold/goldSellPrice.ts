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
  tokenListPriceUsd,
  now = Date.now(),
}: {
  feedPriceUsd: number | null
  feedIsFallback: boolean
  feedFetchedAt: number | null
  tokenListPriceUsd: BigNumber | null | undefined
  now?: number
}): BigNumber | null {
  const feedIsFresh =
    !!feedPriceUsd &&
    !feedIsFallback &&
    !!feedFetchedAt &&
    now - feedFetchedAt <= GOLD_SELL_FEED_MAX_AGE_MS
  if (feedIsFresh) return new BigNumber(feedPriceUsd)
  if (tokenListPriceUsd && tokenListPriceUsd.gt(0)) return tokenListPriceUsd
  return null
}

/**
 * The gold token the Vender oro steps convert with: the gold price feed (same as
 * Inicio, Invertir and Oro) when it is fresh and real, else the token list price,
 * else no price. Steps 2 and 3 pass the price step 1 used, so all three agree
 * until the quote takes over.
 */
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
          tokenListPriceUsd: xaut0Token.priceUsd,
        })
    return { ...xaut0Token, priceUsd, lastKnownPriceUsd: priceUsd }
  }, [xaut0Token, feedPriceUsd, feedIsFallback, feedIsDegraded, feedFetchedAt, stepOnePriceUsd])
}
