import { createSelector } from 'reselect'
import { goldPriceIsDegradedSelector } from 'src/gold/selectors'
import { RootState } from 'src/redux/reducers'

// Gold's USD price lives in its own feed, not in the token list. COPm has
// none on purpose: its peso peg is not its market price, so a COPm swap is
// held to the quote's own price impact.
export interface SwapReferencePrices {
  goldPriceUsd: number | null
  goldPriceFetchedAt: number | null
}

export const swapReferencePricesSelector = createSelector(
  [
    (state: RootState) => state.gold.goldPriceUsd,
    (state: RootState) => state.gold.goldPriceFetchedAt,
    goldPriceIsDegradedSelector,
  ],
  (goldPriceUsd, goldPriceFetchedAt, goldDegraded): SwapReferencePrices => ({
    goldPriceUsd: goldDegraded ? null : (goldPriceUsd ?? null),
    goldPriceFetchedAt: goldPriceFetchedAt ?? null,
  })
)
