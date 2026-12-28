import * as Sentry from '@sentry/react-native'
import BigNumber from 'bignumber.js'
import { useAsyncCallback } from 'react-async-hook'
import { SENTRY_ENABLED } from 'src/config'
import { BusinessFeature } from 'src/sentry/captureBusinessError'
import { useSelector } from 'src/redux/hooks'
import {
  FetchQuoteResponse,
  Field,
  ParsedSwapAmount,
  SquidDegradationError,
  SwapTransaction,
  SwapType,
  UNISWAP_V4_PROVIDER,
  UniswapV4BatchCall,
  UniswapV4Permit2Metadata,
  isSquidDegradationError,
} from 'src/swap/types'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import { canSendAcceptedLoss } from 'src/swap/swapQuoteRequest'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import {
  PreparedTransactionsResult,
  TransactionRequest,
  prepareTransactions,
} from 'src/viem/prepareTransactions'
import { networkIdToNetwork } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { withLiveSpendBalances } from 'src/viem/feeCurrencyAtSend'
import {
  guardSwapQuote,
  quoteTotalLossBps,
  reportQuoteRefusal,
  SwapPriceCost,
  swapPriceCost,
  swapPriceCheck,
  SwapQuotePriceCheck,
  SwapQuoteRequest,
} from 'src/swap/quoteGuards'
import { SWAP_QUOTE_TIMEOUT_MS, fetchSwapQuoteAtomic } from 'src/swap/swapQuoteRequest'
import { Address, Hex, encodeFunctionData, erc20Abi, zeroAddress } from 'viem'
import { SwapReferencePrices, swapReferencePricesSelector } from 'src/swap/referencePrices'

// Apply a multiplier for the decreased swap amount to account for the
// varying gas fees of different swap providers (or even the same swap)
const DECREASED_SWAP_AMOUNT_GAS_FEE_MULTIPLIER = 1.2

export const NO_QUOTE_ERROR_MESSAGE = 'No quote available'

// Marker for upstream errors that are transient by nature (429 rate limit
// exhausted, 502 squid upstream unavailable). SwapScreen recognizes this
// prefix and shows a friendlier inline "try again" notification instead of
// the generic crash sheet.
export const SWAP_UPSTREAM_TRANSIENT_ERROR = 'SWAP_UPSTREAM_TRANSIENT'

/**
 * Error subclass thrown when backend returns the enriched Squid-degradation
 * envelope on /api/swap/quote (backend PR #228, 2026-08-22). Preserves the
 * legacy `SWAP_UPSTREAM_TRANSIENT:{status}:{body}` message shape so
 * existing consumers that pattern-match on the message keep working, and
 * additionally exposes the parsed envelope so the SwapScreen banner can
 * render the correct variant (rate-limited-with-retry-after,
 * unavailable-with-USDT-fallback, or generic unavailable).
 */
export class SquidDegradationErr extends Error {
  readonly envelope: SquidDegradationError
  readonly status: number

  constructor(status: number, envelope: SquidDegradationError, bodyText: string) {
    super(`${SWAP_UPSTREAM_TRANSIENT_ERROR}:${status}:${bodyText}`)
    this.name = 'SquidDegradationErr'
    this.status = status
    this.envelope = envelope
  }
}

/**
 * Parse a 429/502 response body against the enriched envelope schema.
 * Returns the typed envelope if the body matches, else null (legacy 502/429
 * without envelope, or JSON parse error). Caller falls back to generic
 * SWAP_UPSTREAM_TRANSIENT handling in that case.
 */
function parseSquidEnvelope(bodyText: string): SquidDegradationError | null {
  try {
    const parsed = JSON.parse(bodyText)
    return isSquidDegradationError(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * Add Sentry breadcrumb + scope tags for the enriched Squid envelope so the
 * backend dashboard can split swap-error metrics by code / route /
 * fallback availability. `message` is deliberately NOT logged — it's an
 * internal English string that could leak tech vocabulary.
 */
function tagSquidDegradation(envelope: SquidDegradationError, status: number): void {
  if (!SENTRY_ENABLED) return
  Sentry.withScope((scope) => {
    scope.setTag('swap_error_code', envelope.error)
    scope.setTag('swap_error_route', envelope.route)
    scope.setTag('swap_error_fallback_hint', envelope.fallback_hint ?? 'none')
    scope.setTag('swap_error_http_status', String(status))
    scope.addBreadcrumb({
      category: 'swap.error',
      level: 'warning',
      data: {
        code: envelope.error,
        route: envelope.route,
        fallback_hint: envelope.fallback_hint,
        retry_after_seconds: envelope.retry_after_seconds,
        status,
      },
    })
  })
}

/**
 * Shared throw path for 429/502 responses. Parses the enriched envelope
 * when present and throws SquidDegradationErr; otherwise throws a plain
 * Error with the legacy SWAP_UPSTREAM_TRANSIENT prefix so downstream
 * pattern-matching keeps working.
 */
export function throwTransientError(status: number, bodyText: string): never {
  const envelope = parseSquidEnvelope(bodyText)
  if (envelope) {
    tagSquidDegradation(envelope, status)
    throw new SquidDegradationErr(status, envelope, bodyText)
  }
  throw new Error(`${SWAP_UPSTREAM_TRANSIENT_ERROR}:${status}:${bodyText}`)
}

// Tag every subsequent Sentry event on the current scope with the source
// that produced the winning quote. Backend owns a dashboard that splits
// swap metrics by provider (squid vs uniswap_v4 vs future) — this is the
// wallet-side signal that feeds it. Prefer the new `source` field the
// backend introduced with the Uniswap V4 fallback; fall back to the
// legacy swapProvider; ultimately 'unknown' when neither is present so
// events remain visible on the dashboard even if the response is malformed.
// Emit as breadcrumb rather than a persistent client-scope tag so an
// unrelated later capture does not carry the stale swap_source from the
// previous quote. Sentry issue detail still surfaces the source via the
// breadcrumb trail on any swap-related failure.
function tagSwapSource(response: FetchQuoteResponse): void {
  if (!SENTRY_ENABLED) return
  const source = response.details.source ?? response.details.swapProvider ?? 'unknown'
  Sentry.addBreadcrumb({
    category: 'swap.source',
    level: 'info',
    message: `swap source = ${source}`,
    data: { source },
  })
}

export interface FetchSwapQuoteArgs {
  fromTokenId: string
  toTokenId: string
  /** Sell amount in whole token units (not wei) */
  amount: string
  walletAddress: string
  slippagePercentage?: string
  /** Optional signal to cancel an in-flight quote when inputs become stale. */
  signal?: AbortSignal
  /**
   * When true, Squid skips the transactionRequest build and the per-wallet
   * 10 RPS rate-limit bucket is NOT charged. Use for planning / route-
   * selection fan-out (e.g. useMultiSwapQuote running N parallel previews).
   *
   * The response has empty `to`, `data`, `value`, `gas`, `allowanceTarget`
   * fields — it is NOT executable. Use false (the default) when the user
   * commits to a route and the wallet needs the prepared transactions to
   * actually submit on-chain.
   */
  quoteOnly?: boolean
  /** Lets a preview tell what its price costs (swapPriceCost). */
  priceCheck?: SwapQuotePriceCheck
  /** The shown loss row decides the 5% / 15% stop, as on the signing quote. */
  shownCostDecides?: boolean
  /** Slippage cap for the guard; pass the signing quote's so both agree. */
  maxSlippagePercent?: number
  /** Only when the signing quote is a batch one too, so both price the same fee. */
  atomicBatch?: boolean
  /** The batch runs once the wallet is activated: price it as activated. */
  activateFirst?: boolean
}

export interface FetchSwapQuoteResult {
  fromTokenId: string
  toTokenId: string
  /** Raw sell amount in whole token units */
  swapAmount: { FROM: BigNumber; TO: BigNumber }
  price: string
  provider: string
  estimatedPriceImpact: string | null
  /** Squid's app-fee percentage included in the price, as decimal string. */
  appFeePercentageIncludedInPrice?: string
  // Set only when the caller passed a priceCheck.
  priceCost?: SwapPriceCost | null
}

// Fetch `/api/swap/quote` against the TuCop backend (proxy over Squid Router).
// Squid enforces a per-wallet rate limit of 10 RPS keyed by the userAddress we
// forward upstream. The backend passes 429 / 502 through unchanged so the
// wallet can react appropriately:
//
//   - 429 (rate limit): respect Retry-After (capped at 5s), otherwise
//     exponential 0.5s -> 1s -> 2s, up to 3 retries.
//   - 502 (squid upstream unavailable): single 1s retry, then give up.
//   - 400 (validation): NEVER retry.
//   - other: pass through.
//
// Two protections against amplifying the user's per-wallet bucket:
//   1. In-flight dedupe: identical concurrent requests (same query URL, which
//      encodes every param affecting the upstream answer) share one promise.
//   2. AbortSignal support: callers cancel in-flight fetches when their
//      inputs become stale (e.g. user keeps typing in the amount field).
const SWAP_QUOTE_429_MAX_RETRIES = 3
const SWAP_QUOTE_429_RETRY_CAP_MS = 5_000
const SWAP_QUOTE_502_MAX_RETRIES = 1
const SWAP_QUOTE_502_RETRY_DELAY_MS = 1_000

const inFlightQuoteRequests = new Map<string, Promise<Response>>()

// One attempt, ended when the search's time is up: a backend that never
// answers fails the quote (no-price line with Reintentar) instead of leaving
// the screen searching. The caller's own abort still wins.
async function fetchQuoteAttempt(
  requestUrl: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    return await fetch(requestUrl, { signal: controller.signal })
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new Error(`Swap quote timed out after ${SWAP_QUOTE_TIMEOUT_MS}ms`)
    }
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

async function fetchSwapQuoteWithBackoff(
  requestUrl: string,
  signal?: AbortSignal
): Promise<Response> {
  // Share an in-flight request for the same URL. Every caller gets a Response
  // clone — never the original — so each can independently call .json() or
  // .text() without competing for the single Response body stream.
  const existing = inFlightQuoteRequests.get(requestUrl)
  if (existing) {
    const shared = await existing
    return shared.clone()
  }

  const promise = (async (): Promise<Response> => {
    let attempts429 = 0
    let attempts502 = 0
    // SWAP_QUOTE_TIMEOUT_MS covers the whole search, retries and waits included.
    const deadline = Date.now() + SWAP_QUOTE_TIMEOUT_MS
    const remainingMs = () => Math.max(deadline - Date.now(), 0)
    while (true) {
      const response = await fetchQuoteAttempt(requestUrl, remainingMs(), signal)

      if (response.status === 429) {
        if (attempts429 >= SWAP_QUOTE_429_MAX_RETRIES) return response
        const retryAfterRaw = response.headers.get('retry-after')
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN
        const backoffMs = Number.isFinite(retryAfterSec)
          ? Math.min(retryAfterSec * 1000, SWAP_QUOTE_429_RETRY_CAP_MS)
          : Math.min(500 * 2 ** attempts429, SWAP_QUOTE_429_RETRY_CAP_MS)
        if (backoffMs >= remainingMs()) return response
        attempts429 += 1
        await new Promise((resolve) => setTimeout(resolve, backoffMs))
        continue
      }

      if (response.status === 502) {
        if (attempts502 >= SWAP_QUOTE_502_MAX_RETRIES) return response
        if (SWAP_QUOTE_502_RETRY_DELAY_MS >= remainingMs()) return response
        attempts502 += 1
        await new Promise((resolve) => setTimeout(resolve, SWAP_QUOTE_502_RETRY_DELAY_MS))
        continue
      }

      // 2xx, 3xx, 400, other 5xx: never retry.
      return response
    }
  })()

  inFlightQuoteRequests.set(requestUrl, promise)
  // .finally() returns a derived promise that rethrows any rejection from the
  // original. Without an explicit .catch, the derived promise becomes an
  // unhandled rejection (Node logs it, jest fails the test). Swallowing here
  // only affects this side-channel; the real consumer still awaits `promise`
  // below and handles the error normally.
  promise
    .finally(() => {
      if (inFlightQuoteRequests.get(requestUrl) === promise) {
        inFlightQuoteRequests.delete(requestUrl)
      }
    })
    .catch(() => {
      /* cleanup-only side-channel; the real consumer awaits `promise` below */
    })

  // First caller gets a clone too so the cached promise still has a readable
  // body for subsequent in-flight callers.
  const settled = await promise
  return settled.clone()
}

/**
 * Lightweight quote fetcher for price discovery only - no tx preparation.
 * Used by useMultiSwapQuote to fetch N parallel quotes without React state.
 */
export async function fetchSwapQuote(args: FetchSwapQuoteArgs): Promise<FetchSwapQuoteResult> {
  const {
    fromTokenId,
    toTokenId,
    amount,
    walletAddress,
    slippagePercentage = '0.5',
    signal,
    quoteOnly,
    priceCheck,
    shownCostDecides,
    maxSlippagePercent,
    atomicBatch = false,
    activateFirst = false,
  } = args

  // Token IDs are in the form "networkId:0xaddress"
  const fromAddress = fromTokenId.split(':')[1]
  const toAddress = toTokenId.split(':')[1]
  const fromNetworkId = fromTokenId.split(':')[0]
  const toNetworkId = toTokenId.split(':')[0]

  const params: Record<string, string> = {
    ...(toAddress && { buyToken: toAddress }),
    buyIsNative: 'false',
    buyNetworkId: toNetworkId,
    ...(fromAddress && { sellToken: fromAddress }),
    sellIsNative: 'false',
    sellNetworkId: fromNetworkId,
    sellAmount: amount,
    userAddress: walletAddress,
    slippagePercentage,
    // quoteOnly=true asks Squid to skip the executable transactionRequest
    // build, which keeps the per-wallet 10 RPS rate-limit bucket idle. The
    // response is for planning only (empty to/data/value/gas/allowanceTarget).
    // The wallet calls a fresh quote with quoteOnly=false at commit time to
    // get the real prepared transactions.
    ...(quoteOnly && { quoteOnly: 'true' }),
    // Only the VPS backend knows it; Railway answers 400 to the parameter.
    ...(activateFirst && canSendAcceptedLoss() && { activateFirst: 'true' }),
  }
  const response = await fetchSwapQuoteAtomic(
    params,
    (url) => fetchSwapQuoteWithBackoff(url, signal),
    { atomicBatch }
  )

  if (!response.ok) {
    const bodyText = await response.text()
    // Tag transient upstream errors (429 rate-limit exhausted, 502 squid
    // down) so callers (useMultiSwapQuote, SwapScreen) can show a softer
    // "try again" notification instead of the generic crash sheet. When
    // the body parses as the enriched envelope (backend PR #228), throw
    // SquidDegradationErr so SwapScreen can render the right banner
    // variant (rate-limit countdown, USDT fallback hint, or generic).
    if (response.status === 502) reportQuoteRefusal(bodyText, 'swap')
    if (response.status === 429 || response.status === 502) {
      throwTransientError(response.status, bodyText)
    }
    throw new Error(bodyText)
  }

  const quote: FetchQuoteResponse = await response.json()

  if (!quote.unvalidatedSwapTransaction) {
    throw new Error(NO_QUOTE_ERROR_MESSAGE)
  }

  tagSwapSource(quote)
  const previewRequest: SwapQuoteRequest = {
    walletAddress,
    sellToken: fromAddress,
    buyToken: toAddress,
    sellAmount: amount,
    executable: false,
    // The preview stops on the same figure as the signing quote.
    ...(priceCheck && { priceCheck }),
    ...(shownCostDecides && { shownCostDecides }),
    ...(maxSlippagePercent !== undefined && { maxSlippagePercent }),
  }
  guardSwapQuote(quote, previewRequest, 'swap')

  const tx = quote.unvalidatedSwapTransaction
  return {
    ...(priceCheck && { priceCost: swapPriceCost(quote, previewRequest) }),
    fromTokenId,
    toTokenId,
    swapAmount: {
      FROM: new BigNumber(tx.sellAmount),
      TO: new BigNumber(tx.buyAmount),
    },
    price: tx.price,
    provider: quote.details.swapProvider,
    estimatedPriceImpact: tx.estimatedPriceImpact,
    // Exposed so multi-step previews can aggregate appFee across legs without
    // having to call the heavier fetchSwapQuoteForExecution path. May be
    // undefined when Squid does not return an app-fee field for the route.
    appFeePercentageIncludedInPrice: tx.appFeePercentageIncludedInPrice,
  }
}

interface BaseQuoteResult {
  swapType: SwapType
  toTokenId: string
  fromTokenId: string
  swapAmount: BigNumber
  price: string
  provider: string
  estimatedPriceImpact: string | null
  preparedTransactions: PreparedTransactionsResult
  receivedAt: number
  allowanceTarget: string
  appFeePercentageIncludedInPrice: string | undefined
  sellAmount: string
  /**
   * Present ONLY when `provider === "uniswap-v4"` AND user is NOT
   * EIP-7702 delegated. SwapScreen forwards this into the SwapInfo
   * dispatched with swapStart so the wallet-side uniswap-v4 saga can
   * sign the Permit2 typed data + POST /build-tx.
   */
  permit2?: UniswapV4Permit2Metadata
  /**
   * Present ONLY when `provider === "uniswap-v4"` AND user IS EIP-7702
   * delegated. Prebuilt inner calls the wallet wraps in
   * BatchExecutor.execute() for one atomic tx.
   */
  batchCalls?: UniswapV4BatchCall[]
  // What the price costs; set on Pesos and Oro pairs when it can be told.
  priceCost?: SwapPriceCost | null
  // The loss accepted when this quote was asked, and the backend's measure.
  acceptedLossBps?: number
  totalLossBps?: number | null
  // Base units of the buy token the route guarantees, after slippage.
  guaranteedBuyAmount?: string
  // Nothing from this quote is signed: the wallet is activated first, then
  // quoted again (swap/activation).
  needsActivation?: boolean
}

interface SameChainQuoteResult extends BaseQuoteResult {
  swapType: 'same-chain'
}

interface CrossChainQuoteResult extends BaseQuoteResult {
  swapType: 'cross-chain'
  estimatedDurationInSeconds: number
  maxCrossChainFee: string
  estimatedCrossChainFee: string
}

export type QuoteResult = SameChainQuoteResult | CrossChainQuoteResult

async function createBaseSwapTransactions(
  fromToken: TokenBalance,
  updatedField: Field,
  unvalidatedSwapTransaction: SwapTransaction,
  walletAddress: string,
  worstCaseSellAmount: string
) {
  const baseTransactions: TransactionRequest[] = []

  const { allowanceTarget, from, to, value, data, gas, estimatedGasUse } =
    unvalidatedSwapTransaction

  // Approve amount comes from the backend-computed `worstCaseSellAmount`
  // (backend PR #220, 2026-08-21), in wei of sellToken. Backend-authoritative
  // across Squid + V4 Permit2 + V4 batchCalls. Replaces the old dimensionally
  // broken `buyAmount * guaranteedPrice` client-side formula that produced
  // approvals off by up to 10^12x on cross-decimal buy-mode swaps.
  const amountToApprove = BigInt(worstCaseSellAmount)

  // If the sell token is ERC-20, we need to check the allowance and add an
  // approval transaction if necessary
  if (allowanceTarget !== zeroAddress && fromToken.address) {
    const approvedAllowanceForSpender = await publicClient[
      networkIdToNetwork[fromToken.networkId]
    ].readContract({
      address: fromToken.address as Address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [walletAddress as Address, allowanceTarget as Address],
    })

    if (approvedAllowanceForSpender < amountToApprove) {
      const data = encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [allowanceTarget as Address, amountToApprove],
      })

      const approveTx: TransactionRequest = {
        from: from as Address,
        to: fromToken.address as Address,
        data,
      }
      baseTransactions.push(approveTx)
    }
  }

  // Uniswap V4 fallback: backend emits the sentinel data: "0x" and the
  // real calldata is fetched later via POST /api/swap/build-tx after the
  // wallet signs the Permit2 typed data. Do NOT push a swap tx here —
  // submitting "0x" as swap data burns gas without executing anything.
  // The uniswap-v4 saga rehydrates + submits the real tx after the
  // approve (if any) confirms.
  if (data === '0x') {
    return {
      amountToApprove,
      baseTransactions,
    }
  }

  const swapTx: TransactionRequest & { gas: bigint } = {
    from: from as Address,
    to: to as Address,
    value: BigInt(value ?? 0),
    data: data as Hex,
    // This may not be entirely accurate for now
    // without the approval transaction being executed first.
    // See https://www.notion.so/valora-inc/Fee-currency-selection-logic-4c207244893748bd85e23b754334f42d?pvs=4#8b7c27d31ebf4fca981f81e9411f86ee
    // We control this from our API.
    gas: BigInt(gas),
    // This is the estimated gas use returned by the API.
    _estimatedGasUse: estimatedGasUse != null ? BigInt(estimatedGasUse) : undefined,
  }
  baseTransactions.push(swapTx)

  return {
    amountToApprove,
    baseTransactions,
  }
}

async function prepareSwapTransactions(
  fromToken: TokenBalance,
  updatedField: Field,
  unvalidatedSwapTransaction: SwapTransaction,
  feeCurrencies: TokenBalance[],
  walletAddress: string,
  worstCaseSellAmount: string
): Promise<PreparedTransactionsResult> {
  const { amountToApprove, baseTransactions } = await createBaseSwapTransactions(
    fromToken,
    updatedField,
    unvalidatedSwapTransaction,
    walletAddress,
    worstCaseSellAmount
  )
  // Uniswap V4 + user already approved Permit2: baseTransactions is empty
  // because the sentinel swap tx is skipped and no ERC20 approve is needed.
  // Downstream `prepareTransactions` would throw inside `getFeeDecimals`
  // (its feeCurrency loop runs `tryEstimateTransactions` on the empty array
  // which yields an empty result, then `getFeeCurrency([])` returns
  // undefined and the non-native COPm fee-currency branch throws
  // "must be native"). Return a trivial possible-result instead so the
  // preview screen still renders — the uniswap-v4 saga does the real
  // prepare-and-submit after the Permit2 sign + build-tx roundtrip.
  if (baseTransactions.length === 0) {
    const feeCurrency = feeCurrencies.find((tok) => tok.isNative) ?? feeCurrencies[0] ?? fromToken
    return {
      type: 'possible',
      transactions: [],
      feeCurrency,
    }
  }
  const live = await withLiveSpendBalances({
    network: networkIdToNetwork[fromToken.networkId],
    spendToken: fromToken,
    feeCurrencies,
    address: walletAddress as Address,
  })
  return prepareTransactions({
    feeCurrencies: live.feeCurrencies,
    spendToken: live.spendToken,
    spendTokenAmount: new BigNumber(amountToApprove.toString()),
    decreasedAmountGasFeeMultiplier: DECREASED_SWAP_AMOUNT_GAS_FEE_MULTIPLIER,
    baseTransactions,
    // We still want to prepare the transactions even if the user doesn't have enough balance
    throwOnSpendTokenAmountExceedsBalance: false,
    origin: 'swap',
  })
}

// Gas held back for the one batch sent after activation (two pools, approves
// and our fee), so Max and a short fee balance are caught before the wallet is
// activated. Its transaction is never sent: the quote after activation
// prepares the real one.
const ACTIVATED_SWAP_GAS_RESERVE = BigInt(1_500_000)

async function prepareActivatedSwapReserve(
  fromToken: TokenBalance,
  sellAmount: string,
  feeCurrencies: TokenBalance[],
  walletAddress: string
): Promise<PreparedTransactionsResult> {
  const live = await withLiveSpendBalances({
    network: networkIdToNetwork[fromToken.networkId],
    spendToken: fromToken,
    feeCurrencies,
    address: walletAddress as Address,
  })
  return prepareTransactions({
    feeCurrencies: live.feeCurrencies,
    spendToken: live.spendToken,
    spendTokenAmount: new BigNumber(sellAmount),
    decreasedAmountGasFeeMultiplier: DECREASED_SWAP_AMOUNT_GAS_FEE_MULTIPLIER,
    baseTransactions: [
      {
        from: walletAddress as Address,
        to: walletAddress as Address,
        data: '0x',
        gas: ACTIVATED_SWAP_GAS_RESERVE,
      },
    ],
    throwOnSpendTokenAmountExceedsBalance: false,
    origin: 'swap',
  })
}

function useSwapQuote({
  networkId,
  slippagePercentage,
  enableAppFee,
  offerActivation = false,
}: {
  networkId: NetworkId
  slippagePercentage: string
  enableAppFee: boolean
  // May ask a one-transaction quote that needs the wallet activated first.
  offerActivation?: boolean
}) {
  const walletAddress = useSelector(walletAddressSelector)
  const feeCurrencies = useSelector((state) => feeCurrenciesSelector(state, networkId))
  const referencePrices = useSelector(swapReferencePricesSelector)

  const refreshQuote = useAsyncCallback(
    async (
      fromToken: TokenBalance,
      toToken: TokenBalance,
      swapAmount: ParsedSwapAmount,
      updatedField: Field,
      // Sent only after the person accepts the loss on the review.
      acceptedLossBps?: number
    ): Promise<QuoteResult | null> => {
      if (!walletAddress) {
        // should never happen
        Logger.error('SwapScreen@useSwapQuote', 'No wallet address found when refreshing quote')
        return null
      }

      if (!swapAmount[updatedField].gt(0)) {
        return null
      }

      const decimals = updatedField === Field.FROM ? fromToken.decimals : toToken.decimals
      const swapAmountInWei = new BigNumber(swapAmount[updatedField]).shiftedBy(decimals)
      if (swapAmountInWei.lte(0)) {
        return null
      }

      const swapAmountParam = updatedField === Field.FROM ? 'sellAmount' : 'buyAmount'
      const params = {
        ...(toToken.address && { buyToken: toToken.address }),
        buyIsNative: (toToken.isNative ?? false).toString(),
        buyNetworkId: toToken.networkId,
        ...(fromToken.address && { sellToken: fromToken.address }),
        sellIsNative: (fromToken.isNative ?? false).toString(),
        sellNetworkId: fromToken.networkId,
        [swapAmountParam]: swapAmountInWei.toFixed(0, BigNumber.ROUND_DOWN),
        userAddress: walletAddress ?? '',
        slippagePercentage,
        ...(enableAppFee === true && { enableAppFee: enableAppFee.toString() }),
        ...(acceptedLossBps !== undefined && { acceptedImpactBps: String(acceptedLossBps) }),
        // Only the VPS backend knows it; Railway answers 400 to the parameter.
        ...(offerActivation &&
          updatedField === Field.FROM &&
          canSendAcceptedLoss() && { activateFirst: 'true' }),
      }
      // Cambiar runs any batchCalls through one BatchExecutor.execute (uniswapV4Saga).
      const response = await fetchSwapQuoteAtomic(params, (url) => fetchSwapQuoteWithBackoff(url), {
        atomicBatch: true,
      })

      if (!response.ok) {
        const bodyText = await response.text()
        // Tag transient upstream errors so the SwapScreen can show a softer
        // "try again" inline notification instead of the generic "Algo no
        // salio como esperabamos" sheet that the wallet uses for unexpected
        // failures. 429 reaches here only after the in-flight wrapper has
        // exhausted its 3 retries; 502 only after the wrapper's single retry.
        // Enriched envelope (backend PR #228) throws SquidDegradationErr so
        // the SwapScreen banner can render the specific variant.
        if (response.status === 502) reportQuoteRefusal(bodyText, 'swap')
        if (response.status === 429 || response.status === 502) {
          throwTransientError(response.status, bodyText)
        }
        throw new Error(bodyText)
      }

      const quote: FetchQuoteResponse = await response.json()

      if (!quote.unvalidatedSwapTransaction) {
        throw new Error(NO_QUOTE_ERROR_MESSAGE)
      }

      tagSwapSource(quote)
      const guardRequest: SwapQuoteRequest = {
        walletAddress,
        sellToken: fromToken.address ?? '',
        buyToken: toToken.address ?? '',
        sellAmount:
          updatedField === Field.FROM
            ? swapAmountInWei.toFixed(0, BigNumber.ROUND_DOWN)
            : undefined,
        sellIsNative: !!fromToken.isNative,
        priceCheck: swapPriceCheck(fromToken, toToken, referencePrices),
        shownCostDecides: true,
        acceptedLossBps,
      }
      guardSwapQuote(quote, guardRequest, 'swap')
      const priceCost = swapPriceCost(quote, guardRequest)

      const swapPrice = quote.unvalidatedSwapTransaction.price
      const price =
        updatedField === Field.FROM
          ? swapPrice
          : new BigNumber(1).div(new BigNumber(swapPrice)).toFixed()
      const estimatedPriceImpact = quote.unvalidatedSwapTransaction.estimatedPriceImpact
      const needsActivation = quote.details.needsActivation === true
      // Before activation the batch can't be estimated (the account has no
      // code yet) and is never sent: the quote after activation prepares it.
      const preparedTransactions: PreparedTransactionsResult = needsActivation
        ? await prepareActivatedSwapReserve(
            fromToken,
            quote.unvalidatedSwapTransaction.sellAmount,
            feeCurrencies,
            walletAddress
          )
        : await prepareSwapTransactions(
            fromToken,
            updatedField,
            quote.unvalidatedSwapTransaction,
            feeCurrencies,
            walletAddress,
            quote.details.worstCaseSellAmount
          )

      const baseQuoteResult: BaseQuoteResult = {
        swapType: quote.unvalidatedSwapTransaction.swapType,
        toTokenId: toToken.tokenId,
        fromTokenId: fromToken.tokenId,
        swapAmount: swapAmount[updatedField],
        price,
        provider: quote.details.swapProvider,
        estimatedPriceImpact,
        preparedTransactions,
        receivedAt: Date.now(),
        appFeePercentageIncludedInPrice:
          quote.unvalidatedSwapTransaction.appFeePercentageIncludedInPrice,
        allowanceTarget: quote.unvalidatedSwapTransaction.allowanceTarget,
        sellAmount: quote.unvalidatedSwapTransaction.sellAmount,
        permit2: quote.details.permit2,
        batchCalls: quote.details.batchCalls,
        priceCost,
        acceptedLossBps,
        totalLossBps: quoteTotalLossBps(quote),
        guaranteedBuyAmount: quote.details.guaranteedBuyAmount ?? undefined,
        needsActivation,
      }

      if (quote.unvalidatedSwapTransaction.swapType === 'cross-chain') {
        return {
          ...baseQuoteResult,
          estimatedDurationInSeconds: quote.unvalidatedSwapTransaction.estimatedDuration,
          maxCrossChainFee: quote.unvalidatedSwapTransaction.maxCrossChainFee,
          estimatedCrossChainFee: quote.unvalidatedSwapTransaction.estimatedCrossChainFee,
        }
      } else {
        return baseQuoteResult as SameChainQuoteResult
      }
    },
    {
      // Keep last result when refreshing
      setLoading: (state) => ({ ...state, loading: true }),
      onError: (error: Error) => {
        Logger.warn('SwapScreen@useSwapQuote', 'error from approve swap url', error)
      },
    }
  )

  const clearQuote = () => {
    refreshQuote.reset()
  }

  return {
    quote: refreshQuote.result ?? null,
    refreshQuote: refreshQuote.execute,
    fetchSwapQuoteError: refreshQuote.error,
    fetchingSwapQuote: refreshQuote.loading,
    clearQuote,
  }
}

export interface FetchSwapQuoteForExecutionArgs extends FetchSwapQuoteArgs {
  fromToken: TokenBalance
  // Its USD price backs the value check; without it the quote's own
  // price impact decides.
  toToken?: TokenBalance
  referencePrices?: SwapReferencePrices
  feeCurrencies: TokenBalance[]
  feature?: BusinessFeature
  // The loss the person accepted for this amount (see SwapQuoteRequest.acceptedLossBps).
  acceptedLossBps?: number
  // Only for legs whose screen can show the loss checkbox, and Oro's one
  // retry of a quote the person already reviewed.
  shownCostDecides?: boolean
}

export interface FetchSwapQuoteForExecutionResult extends FetchSwapQuoteResult {
  // What the price costs on a Pesos or Oro pair, when it can be told.
  priceCost?: SwapPriceCost | null
  preparedTransactions: PreparedTransactionsResult
  receivedAt: number
  appFeePercentageIncludedInPrice: string | undefined
  allowanceTarget: string
  sellAmount: string
  swapType: SwapType
  // Worst-case rate after slippage, in buy token per sell token.
  guaranteedPrice?: string
  buyTokenAddress?: string
  /**
   * Present ONLY when `provider === "uniswap-v4"` AND user is NOT
   * EIP-7702 delegated. The wallet-side flow follows the Permit2 ->
   * build-tx -> execute path documented in UniswapV4Permit2Metadata +
   * spec section 12. When present, the returned
   * `preparedTransactions.transactions` contains at most the ERC20
   * approve to Permit2; the swap tx itself is NOT prebuilt (data is the
   * sentinel "0x"). The uniswap-v4 saga rehydrates the real calldata via
   * /api/swap/build-tx after signing.
   */
  permit2?: UniswapV4Permit2Metadata
  /**
   * Present ONLY when `provider === "uniswap-v4"` AND user IS EIP-7702
   * delegated. Backend returns the prebuilt calls the wallet wraps in
   * BatchExecutor.execute() for one atomic tx. No signature involved.
   */
  batchCalls?: UniswapV4BatchCall[]
  // Least buy token the route pays after slippage, when the backend sends it.
  guaranteedBuyAmount?: string
  // The swap exactly as quoted, for callers that build their own approve.
  swapCall: { from: string; to: string; data: string; value: string; gas: string }
}

// Heavy variant: fetches a quote AND builds approve + swap transactions.
// Used by the multi-step orchestrator saga right before each step.
// NOT for UI previews -- use the light fetchSwapQuote for those.
export async function fetchSwapQuoteForExecution(
  args: FetchSwapQuoteForExecutionArgs
): Promise<FetchSwapQuoteForExecutionResult> {
  const {
    fromTokenId,
    toTokenId,
    amount,
    walletAddress,
    slippagePercentage = '0.5',
    fromToken,
    toToken,
    referencePrices,
    maxSlippagePercent,
    feeCurrencies,
    atomicBatch = false,
    feature = 'swap',
    acceptedLossBps,
    shownCostDecides,
  } = args

  const fromAddress = fromTokenId.split(':')[1]
  const toAddress = toTokenId.split(':')[1]
  const fromNetworkId = fromTokenId.split(':')[0]
  const toNetworkId = toTokenId.split(':')[0]

  const params: Record<string, string> = {
    ...(toAddress && { buyToken: toAddress }),
    buyIsNative: 'false',
    buyNetworkId: toNetworkId,
    ...(fromAddress && { sellToken: fromAddress }),
    sellIsNative: 'false',
    sellNetworkId: fromNetworkId,
    sellAmount: amount,
    userAddress: walletAddress,
    slippagePercentage,
    ...(acceptedLossBps !== undefined && { acceptedImpactBps: String(acceptedLossBps) }),
  }
  const response = await fetchSwapQuoteAtomic(params, (url) => fetchSwapQuoteWithBackoff(url), {
    atomicBatch,
  })

  if (!response.ok) {
    throw new Error(await response.text())
  }

  const quote: FetchQuoteResponse = await response.json()

  if (!quote.unvalidatedSwapTransaction) {
    throw new Error(NO_QUOTE_ERROR_MESSAGE)
  }

  tagSwapSource(quote)
  const guardRequest: SwapQuoteRequest = {
    walletAddress,
    sellToken: fromAddress,
    buyToken: toAddress,
    sellAmount: amount,
    priceCheck: swapPriceCheck(fromToken, toToken, referencePrices),
    maxSlippagePercent,
    acceptedLossBps,
    shownCostDecides,
  }
  guardSwapQuote(quote, guardRequest, feature)

  const tx = quote.unvalidatedSwapTransaction
  // Defensive: a planning quote (quoteOnly=true) returns empty to/data/from
  // and is NOT executable. This branch should only ever see a commit quote
  // (quoteOnly=false). If we somehow got a planning response here it means
  // a caller wired the wrong endpoint and we'd silently broadcast garbage.
  //
  // For uniswap-v4 responses, `data` is the sentinel "0x" by design —
  // either the real calldata is fetched via /api/swap/build-tx after the
  // wallet signs the Permit2 typed data (permit2 branch, undelegated
  // EOAs) or prebuilt calls come inline via details.batchCalls
  // (delegated users). In either branch we require `to` + `from` + at
  // least one of {permit2, batchCalls}.
  const isUniswapV4 =
    quote.details.swapProvider === UNISWAP_V4_PROVIDER &&
    (!!quote.details.permit2 || !!quote.details.batchCalls)
  if (!tx.from || !tx.to || (!isUniswapV4 && !tx.data)) {
    throw new Error(
      `fetchSwapQuoteForExecution received a non-executable quote (likely a planning quoteOnly=true response). Refusing to build transactions.`
    )
  }
  const preparedTransactions = await prepareSwapTransactions(
    fromToken,
    Field.FROM,
    tx,
    feeCurrencies,
    walletAddress,
    quote.details.worstCaseSellAmount
  )

  return {
    fromTokenId,
    toTokenId,
    swapAmount: {
      FROM: new BigNumber(tx.sellAmount),
      TO: new BigNumber(tx.buyAmount),
    },
    price: tx.price,
    provider: quote.details.swapProvider,
    estimatedPriceImpact: tx.estimatedPriceImpact,
    preparedTransactions,
    receivedAt: Date.now(),
    appFeePercentageIncludedInPrice: tx.appFeePercentageIncludedInPrice,
    allowanceTarget: tx.allowanceTarget,
    sellAmount: tx.sellAmount,
    swapType: tx.swapType,
    guaranteedPrice: tx.guaranteedPrice,
    buyTokenAddress: tx.buyTokenAddress,
    permit2: quote.details.permit2,
    batchCalls: quote.details.batchCalls,
    guaranteedBuyAmount: quote.details.guaranteedBuyAmount ?? undefined,
    swapCall: { from: tx.from, to: tx.to, data: tx.data, value: tx.value, gas: tx.gas },
    priceCost: swapPriceCost(quote, guardRequest),
  }
}

export default useSwapQuote

/**
 * Extract the enriched Squid envelope from an error caught by consumers of
 * useSwapQuote (SwapScreen, dollarsSpend saga). Prefer the class-based path
 * (`instanceof SquidDegradationErr`) so we get the parsed envelope for free;
 * fall back to parsing the tail of `SWAP_UPSTREAM_TRANSIENT:{status}:{body}`
 * so consumers still get a typed envelope if the Error object crossed a
 * module boundary that broke the class identity (jest reload, redux
 * serialization, etc.). Returns null when the error is not from Squid
 * degradation (generic error, legacy body without envelope, unrelated).
 */
export function extractSquidEnvelope(err: unknown): SquidDegradationError | null {
  if (err instanceof SquidDegradationErr) return err.envelope
  if (!(err instanceof Error) || !err.message) return null
  const prefix = `${SWAP_UPSTREAM_TRANSIENT_ERROR}:`
  if (!err.message.startsWith(prefix)) return null
  // message shape: SWAP_UPSTREAM_TRANSIENT:{status}:{body}
  const rest = err.message.slice(prefix.length)
  const colonIndex = rest.indexOf(':')
  if (colonIndex < 0) return null
  const bodyText = rest.slice(colonIndex + 1)
  return parseSquidEnvelope(bodyText)
}

export const __TESTING__ = {
  createBaseSwapTransactions,
  fetchSwapQuoteWithBackoff,
  parseSquidEnvelope,
  throwTransientError,
  extractSquidEnvelope,
}
