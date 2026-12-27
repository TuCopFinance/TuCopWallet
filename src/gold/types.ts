import type { SwapPriceCost } from 'src/swap/quoteGuards'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import type { ExchangeOrigin } from 'src/swap/types'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'

// XAUt0 token metadata (hardcoded since backend may not have it)
export const XAUT0_DECIMALS = 6
export const XAUT0_SYMBOL = 'XAUt0'
export const XAUT0_NAME = 'Tether Gold'

// 'pending': broadcast, but the receipt wait failed. Outcome unknown, so the
// screen must not offer to submit the same operation again.
export type GoldOperationStatus = 'idle' | 'loading' | 'success' | 'error' | 'pending'

export type GoldIconVariant = 'bar' | 'vault'

export interface PriceAlert {
  id: string
  targetPrice: number // USD per troy ounce
  direction: 'above' | 'below'
  enabled: boolean
  createdAt: number
  triggeredAt?: number
}

// Which upstream produced the price on the last successful fetch. Populated
// from the backend response's `x-provider-source` header (preferred) or the
// `source` body field (fallback). `hardcoded` and `stale-cache` are
// degraded states: hardcoded is the last-resort constant (should never fire
// for XAUt since it is USD-pegged-only, defensive only), stale-cache is
// served from the 24h post-waterfall cache. `undefined` means we could not
// determine the source (older backend that predates the header, or the
// non-backend fallback paths in the wallet). Kept as a discriminated union
// of known values so any new provider backend adds later without wallet
// coordination degrades to undefined + a Logger.warn instead of leaking a
// raw string to Sentry / UI.
export type GoldPriceProviderSource =
  | 'dia'
  | 'coingecko'
  | 'cmc'
  | 'mento'
  | 'hardcoded'
  | 'stale-cache'

export interface GoldPriceData {
  priceUsd: number // Price per troy ounce in USD
  // Percentage change; null when the source does not give it.
  price24hChange: number | null
  timestamp: number
  // TuCop backend price proxy responds with X-Stale: true when the value was
  // served from the 24h stale cache (upstream unreachable but a recent-ish
  // price is available). Only set on backend responses; DIA and the
  // hardcoded fallback leave both undefined.
  isStale?: boolean
  staleAgeSeconds?: number
  providerSource?: GoldPriceProviderSource
}

export interface GoldSwapQuote {
  fromTokenId: string
  toTokenId: string
  fromAmount: string // In smallest units
  toAmount: string // In smallest units (XAUt0 for buy, COPm/USDT for sell)
  pricePerOz: string // USD price per troy ounce at quote time
  estimatedGasFee: string
  estimatedGasFeeUsd: string
  allowanceTarget: string
  preparedTransactions: SerializableTransactionRequest[]
  swapProvider?: string // Provider used for the swap (e.g., 'squid', 'uniswap')
  // Undelegated uniswap-v4 route: the swap tx is built at send time after the
  // Permit2 signature, so preparedTransactions holds only the approve (if any).
  permit2?: UniswapV4Permit2Metadata
  // Integrator fee already discounted from `price` in the swap quote, as
  // percentage 0..100. Matches src/swap/types.ts SwapTransaction shape. The
  // gold confirmation screens render this as a separate line so the user sees
  // it explicitly instead of only in the effective rate.
  appFeePercentageIncludedInPrice?: string
  // What the price costs, when it can be told (see swapPriceCost).
  priceCost?: SwapPriceCost | null
  // The loss accepted when this quote was asked, and the backend's measure.
  acceptedLossBps?: number
  totalLossBps?: number | null
}

export interface GoldBuyInfo {
  fromTokenId: string
  fromAmount: string
  quote: GoldSwapQuote
  origin?: ExchangeOrigin
  pinReason?: string
}

export interface GoldSellInfo {
  toTokenId: string
  xautAmount: string
  quote: GoldSwapQuote
  origin?: ExchangeOrigin
  pinReason?: string
}
