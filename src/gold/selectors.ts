import BigNumber from 'bignumber.js'
import { RootState } from 'src/redux/reducers'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { XAUT0_DECIMALS, XAUT0_NAME, XAUT0_SYMBOL } from './types'

// XAUt0 token address on Celo mainnet (from Squid/MiniPay integration)
const XAUT0_ADDRESS = '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff'

// Fallback XAUt0 token data when not in wallet
const XAUT0_FALLBACK_TOKEN: TokenBalance = {
  tokenId: networkConfig.xaut0TokenId,
  address: XAUT0_ADDRESS,
  networkId: NetworkId['celo-mainnet'],
  decimals: XAUT0_DECIMALS,
  symbol: XAUT0_SYMBOL,
  name: XAUT0_NAME,
  balance: new BigNumber(0),
  priceUsd: null,
  lastKnownPriceUsd: null,
  priceFetchedAt: Date.now(),
  isSwappable: true,
  isCashInEligible: false,
  isCashOutEligible: false,
  isStableCoin: false,
  imageUrl:
    'https://raw.githubusercontent.com/valora-inc/address-metadata/main/assets/tokens/XAUt.png',
}

// XAUt0 token selector - always returns a valid token with address (fallback if not in wallet)
export const xaut0TokenSelector = (state: RootState): TokenBalance => {
  const tokensById = tokensByIdSelector(state, [NetworkId['celo-mainnet']])
  const token = tokensById[networkConfig.xaut0TokenId]

  // Return existing token if found AND has address, otherwise return fallback
  // This ensures the address is always present for swap quotes
  if (token && token.address) {
    return token
  }

  // If token exists but missing address, merge with fallback address
  if (token) {
    return {
      ...XAUT0_FALLBACK_TOKEN,
      ...token,
      address: XAUT0_ADDRESS, // Ensure address is always present
    }
  }

  return XAUT0_FALLBACK_TOKEN
}

// Price selectors
export const goldPriceUsdSelector = (state: RootState) => state.gold.goldPriceUsd

export const lastSellReceiveSelector = (state: RootState) => state.gold.lastSellReceive

export const goldPrice24hChangeSelector = (state: RootState) => state.gold.goldPrice24hChange

export const goldPriceFetchedAtSelector = (state: RootState) => state.gold.goldPriceFetchedAt

export const goldPriceFetchStatusSelector = (state: RootState) => state.gold.priceFetchStatus

// The individual isStale + staleAgeSeconds selectors were replaced by the
// composed goldPriceIsDegradedSelector below (which reads both fields
// inline together with the provider-source signal) — no external consumer
// left, so exporting them just fails the knip regression check.

// UI treats `hardcoded` and `stale-cache` provider-source values as degraded
// signals worth badging even when isStale itself is not set (backend flags a
// degraded response via provider source alone when it did not have to hit
// the 24h post-waterfall cache). The raw source is read inline here instead
// of via a separate exported selector so knip does not flag an unused
// re-export.
export const goldPriceIsDegradedSelector = (state: RootState) => {
  const source = state.gold.goldPriceProviderSource
  if (source === 'hardcoded' || source === 'stale-cache') return true
  if (state.gold.goldPriceIsStale && state.gold.goldPriceStaleAgeSeconds > 300) return true
  return false
}

// The price is the app's hardcoded fallback, not a market price: the screens
// treat it as no price at all.
export const goldPriceIsFallbackSelector = (state: RootState) =>
  state.gold.goldPriceProviderSource === 'hardcoded'

// The kept price may no longer be current: the backend flagged it degraded,
// every source failed (the slice keeps the last real price), or the last
// refresh failed.
export const goldPriceIsOldSelector = (state: RootState) =>
  !!state.gold.goldPriceUsd &&
  state.gold.goldPriceUsd > 0 &&
  (goldPriceIsDegradedSelector(state) || state.gold.priceFetchStatus === 'error')

// Operation status selectors
export const goldBuyStatusSelector = (state: RootState) => state.gold.buyStatus

export const goldSellStatusSelector = (state: RootState) => state.gold.sellStatus

export const goldBuyTxHashSelector = (state: RootState) => state.gold.buyTxHash

export const goldSellTxHashSelector = (state: RootState) => state.gold.sellTxHash

// Price alerts selectors
export const priceAlertsSelector = (state: RootState) => state.gold.priceAlerts

export const enabledPriceAlertsSelector = (state: RootState) =>
  state.gold.priceAlerts.filter((alert) => alert.enabled)

// Error selector
export const goldErrorSelector = (state: RootState) => state.gold.error

// Has seen gold info screen selector
export const hasSeenGoldInfoSelector = (state: RootState) => state.gold.hasSeenGoldInfo

// Preferred icon variant selector
export const goldIconVariantSelector = (state: RootState) => state.gold.preferredIconVariant
