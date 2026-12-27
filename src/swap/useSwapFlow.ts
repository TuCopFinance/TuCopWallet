import BigNumber from 'bignumber.js'
import { useEffect, useMemo, useState } from 'react'
import {
  buildDolaresVirtualToken,
  DOLARES_VIRTUAL_TOKEN_ID,
  MULTI_SWAP_SLIPPAGE_PERCENTAGE,
  planSpend,
  useDollarBalanceSnapshots,
  useMultiSwapQuote,
} from 'src/dollarsSpend'
import { copFxWeekendPauseEndsAt } from 'src/dollarsSpend/fxMarket'
import { useConnectivityState } from 'src/lib/connectivity/useConnectivityState'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'
import { getDynamicConfigParams } from 'src/statsig'
import { DynamicConfigs } from 'src/statsig/constants'
import { StatsigDynamicConfigs } from 'src/statsig/types'
import { pickDisplayFeeCurrency } from 'src/swap/getDisplayFeeCurrency'
import { AppFeeAmount, Field, SwapFeeAmount } from 'src/swap/types'
import useSwapQuote, {
  NO_QUOTE_ERROR_MESSAGE,
  SWAP_UPSTREAM_TRANSIENT_ERROR,
  extractSquidEnvelope,
} from 'src/swap/useSwapQuote'
import { DOLLAR_TOKEN_IDS } from 'src/tokens/dollarGroup'
import { useSwappableTokens, useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import {
  convertTokenToLocalAmount,
  getSupportedNetworkIdsForSwap,
  getTokenDisplayName,
} from 'src/tokens/utils'
import Logger from 'src/utils/Logger'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import { SWAP_PRICE_LIMITS } from 'src/swap/priceLimits'
import {
  isNoGoodPriceError,
  isPriceUnverifiableError,
  noGoodPriceMaxSellAmount,
} from 'src/swap/quoteGuards'
import type { TFunction } from 'i18next'

const TAG = 'swap/useSwapFlow'

// Squid enforces a 10 RPS per-wallet limit; 500 ms collapses keystroke bursts
// into one quote call (same value the Dolares multi-swap uses).
export const FETCH_UPDATED_QUOTE_DEBOUNCE_TIME = 500

// Below this the stablecoin / COPm routes hit minimum-input or slippage
// failures and the tx reverts on chain, so the amount step blocks it.
export const MIN_SWAP_USD = 0.5

// Rough per-leg network fee for the Dolares multi-swap, which has no single
// prepared transaction to read the fee from (measured ~0.016 USD per leg).
const NETWORK_FEE_USD_PER_STEP_ESTIMATE = new BigNumber(0.02)
const NETWORK_FEE_MAX_MULTIPLIER = 1.5

// The remote swap config may ask for more slippage than the quote guard
// accepts; the request never goes past the guard's cap.
export function cappedSlippagePercentage(configured: string | undefined): string {
  const value = Number(configured)
  if (!Number.isFinite(value) || value <= 0) return String(SWAP_PRICE_LIMITS.maxSlippagePercent)
  return String(Math.min(value, SWAP_PRICE_LIMITS.maxSlippagePercent))
}

export function isPesosToken(tokenId: string | undefined) {
  return tokenId === networkConfig.copmTokenId
}

// The backend's "try up to" amount in whole units of `token`, rounded down
// (pesos to the thousand, dollars to the unit) so the person sees a round
// number. A new quote still decides whether it works.
export function suggestedSmallerAmount(
  error: unknown,
  token: { tokenId: string; decimals: number } | undefined
): BigNumber | null {
  const raw = noGoodPriceMaxSellAmount(error)
  if (!raw || !token) return null
  const whole = new BigNumber(raw).shiftedBy(-token.decimals)
  const step = isPesosToken(token.tokenId) ? (whole.gte(1000) ? 1000 : 1) : whole.gte(10) ? 1 : 0.01
  const rounded = whole.div(step).integerValue(BigNumber.ROUND_DOWN).times(step)
  return rounded.gt(0) ? rounded : null
}

// What else to offer when a swap with Pesos could not be priced: Dólares
// only where this same screen can use them instead.
export type PesosUnavailableHint = 'none' | 'tryDollars' | 'receiveDollars'

export function pesosUnavailableHint(
  sellTokenId: string | undefined,
  buyTokenId: string | undefined
): PesosUnavailableHint | undefined {
  const sellsPesos = isPesosToken(sellTokenId)
  const buysPesos = isPesosToken(buyTokenId)
  if (!sellsPesos && !buysPesos) return undefined
  if (sellsPesos && !isDollarsToken(buyTokenId)) return 'tryDollars'
  if (buysPesos && !isDollarsToken(sellTokenId)) return 'receiveDollars'
  return 'none'
}

export function unverifiedPesosHint(
  error: unknown,
  sellTokenId: string | undefined,
  buyTokenId: string | undefined
): PesosUnavailableHint | undefined {
  return isPriceUnverifiableError(error) ? pesosUnavailableHint(sellTokenId, buyTokenId) : undefined
}

export function noPriceText(
  t: TFunction,
  issue: SwapAmountIssue,
  noPriceKey: 'swapFlow.amount.noPrice' | 'goldFlow.sell.noPrice' = 'swapFlow.amount.noPrice'
): string {
  const hint = issue.kind === 'noPrice' ? issue.pesos : undefined
  if (!hint) return t(noPriceKey)
  if (hint === 'none') return t('pesosUnavailable.plain')
  return `${t('pesosUnavailable.plain')} ${t(
    hint === 'tryDollars' ? 'pesosUnavailable.tryDollars' : 'pesosUnavailable.receiveDollars'
  )}`
}

export function isDollarsToken(tokenId: string | undefined) {
  return !!tokenId && (tokenId === DOLARES_VIRTUAL_TOKEN_ID || DOLLAR_TOKEN_IDS.has(tokenId))
}

// Name shown for a token in the exchange screens: Pesos, Dólares, Oro...
export function exchangeTokenName(token: Pick<TokenBalance, 'tokenId' | 'symbol'> | undefined) {
  if (!token) return ''
  if (token.tokenId === networkConfig.xaut0TokenId) return 'Oro'
  return getTokenDisplayName(token.symbol)
}

// The pair lists shared by the pair step and the amount step. XAUt0 is left
// out: gold has its own flow.
export function useSwapTokens() {
  const { swappableFromTokens, swappableToTokens, areSwapTokensShuffled } = useSwappableTokens()
  const dollarSnapshots = useDollarBalanceSnapshots()
  const dolaresVirtualToken = useMemo(
    () =>
      buildDolaresVirtualToken({
        snapshots: dollarSnapshots,
        networkId: networkConfig.defaultNetworkId,
      }),
    [dollarSnapshots]
  )
  // Dolares stays pickable with no dollar balance (buying dollars from pesos).
  const dolaresVirtualTokenForPicker = useMemo(
    (): TokenBalance =>
      dolaresVirtualToken ??
      ({
        tokenId: DOLARES_VIRTUAL_TOKEN_ID,
        address: null,
        networkId: networkConfig.defaultNetworkId,
        symbol: 'Dolares',
        name: getTokenDisplayName('Dolares'),
        decimals: 2,
        balance: new BigNumber(0),
        priceUsd: new BigNumber(1),
        lastKnownPriceUsd: new BigNumber(1),
        priceFetchedAt: Date.now(),
      } as TokenBalance),
    [dolaresVirtualToken]
  )
  const pickerFromTokens = useMemo(
    () => [
      dolaresVirtualTokenForPicker,
      ...swappableFromTokens.filter((t) => t.tokenId !== networkConfig.xaut0TokenId),
    ],
    [swappableFromTokens, dolaresVirtualTokenForPicker]
  )
  const pickerToTokens = useMemo(
    () => [
      dolaresVirtualTokenForPicker,
      ...swappableToTokens.filter((t) => t.tokenId !== networkConfig.xaut0TokenId),
    ],
    [swappableToTokens, dolaresVirtualTokenForPicker]
  )
  return {
    pickerFromTokens,
    pickerToTokens,
    swappableToTokens,
    areSwapTokensShuffled,
    dollarSnapshots,
    dolaresVirtualTokenForPicker,
  }
}

export type SwapAmountIssue =
  | { kind: 'paused'; endsAt: Date }
  | { kind: 'overBalance'; balance: BigNumber }
  | { kind: 'belowMin'; minAmount: BigNumber }
  | { kind: 'feeShort'; decreasedSpendAmount: BigNumber }
  | { kind: 'feeMissing'; feeTokens: string[] }
  | { kind: 'offline' }
  | { kind: 'rateLimited'; seconds: number }
  | { kind: 'noGoodPrice'; maxAmount: BigNumber | null }
  | { kind: 'noPrice'; pesos?: PesosUnavailableHint }

interface Args {
  fromTokenId: string | undefined
  toTokenId: string | undefined
  // Processing format: digits and an optional "." ("1234.5").
  amount: string
}

// Quote, fee and the one blocking issue for a swap of `amount` fromToken ->
// toToken. Used by the amount step and the review step so both show the same
// numbers from the same sources.
export function useSwapFlowQuote({ fromTokenId, toTokenId, amount }: Args) {
  const { maxSlippagePercentage: configSlippage, enableAppFee } = getDynamicConfigParams(
    DynamicConfigs[StatsigDynamicConfigs.SWAP_CONFIG]
  )
  const maxSlippagePercentage = cappedSlippagePercentage(configSlippage)
  const { pickerFromTokens, pickerToTokens, swappableToTokens, dollarSnapshots } = useSwapTokens()
  const tokensById = useSelector((state) =>
    tokensByIdSelector(state, getSupportedNetworkIdsForSwap())
  )
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const { isConnected } = useConnectivityState()

  const fromToken = pickerFromTokens.find((token) => token.tokenId === fromTokenId)
  const toToken = pickerToTokens.find((token) => token.tokenId === toTokenId)

  // Dolares as destination settles into USDT (most liquid), else any dollar.
  const quoteToToken = useMemo(() => {
    if (toToken?.tokenId !== DOLARES_VIRTUAL_TOKEN_ID) return toToken
    const usdt = swappableToTokens.find((t) => t.tokenId === networkConfig.usdtTokenId)
    if (usdt) return usdt
    return swappableToTokens.find((t) => DOLLAR_TOKEN_IDS.has(t.tokenId)) ?? toToken
  }, [toToken, swappableToTokens])

  const isVirtualDolares = fromTokenId === DOLARES_VIRTUAL_TOKEN_ID
  const fromTokenInfo = useTokenInfo(fromToken?.tokenId)
  const fromTokenBalance = isVirtualDolares
    ? (fromToken?.balance ?? new BigNumber(0))
    : (fromTokenInfo?.balance ?? new BigNumber(0))

  const parsedAmount = useMemo(() => {
    const value = new BigNumber(amount || 0)
    return value.isFinite() && value.gt(0) ? value : new BigNumber(0)
  }, [amount])

  const { quote, refreshQuote, fetchSwapQuoteError, fetchingSwapQuote } = useSwapQuote({
    networkId: fromToken?.networkId || networkConfig.defaultNetworkId,
    slippagePercentage: maxSlippagePercentage,
    enableAppFee,
  })

  const quoteMatches =
    !!quote &&
    !!fromToken &&
    !!quoteToToken &&
    quote.fromTokenId === fromToken.tokenId &&
    quote.toTokenId === quoteToToken.tokenId &&
    quote.swapAmount.eq(parsedAmount)

  const fetchQuote = () => {
    if (isVirtualDolares || !fromToken || !quoteToToken || !parsedAmount.gt(0)) return
    refreshQuote(
      fromToken,
      quoteToToken,
      { [Field.FROM]: parsedAmount, [Field.TO]: new BigNumber(0) },
      Field.FROM
    ).catch((error) => {
      Logger.warn(TAG, 'Swap quote refresh failed', error)
    })
  }

  useEffect(() => {
    if (quoteMatches) return
    const timer = setTimeout(fetchQuote, FETCH_UPDATED_QUOTE_DEBOUNCE_TIME)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromToken?.tokenId, quoteToToken?.tokenId, parsedAmount.toString(), quoteMatches])

  const multiSwapPlan = useMemo(() => {
    if (!isVirtualDolares || parsedAmount.lte(0)) return null
    return planSpend({ requestedUsd: parsedAmount, balances: dollarSnapshots })
  }, [isVirtualDolares, parsedAmount, dollarSnapshots])

  const multiSwapQuote = useMultiSwapQuote(
    multiSwapPlan?.steps ?? [],
    quoteToToken?.tokenId ?? '',
    quoteToToken?.decimals ?? 18
  )

  const loading = isVirtualDolares
    ? multiSwapQuote.loading
    : fetchingSwapQuote || (parsedAmount.gt(0) && !quoteMatches && !fetchSwapQuoteError)

  const singleQuote = quoteMatches && !fetchingSwapQuote ? quote : null

  const receiveAmount: BigNumber | null = isVirtualDolares
    ? multiSwapQuote.totalOutToken.gt(0)
      ? multiSwapQuote.totalOutToken
      : null
    : singleQuote
      ? parsedAmount.multipliedBy(singleQuote.price)
      : null

  const slippagePercentage = isVirtualDolares
    ? MULTI_SWAP_SLIPPAGE_PERCENTAGE
    : maxSlippagePercentage

  const availableFeeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, fromToken?.networkId || networkConfig.defaultNetworkId)
  )
  const networkFee: SwapFeeAmount | undefined = useMemo(() => {
    if (isVirtualDolares) {
      const stepCount = multiSwapPlan?.steps.length ?? 0
      if (multiSwapQuote.loading || stepCount === 0) return undefined
      const feeToken = pickDisplayFeeCurrency({
        availableFeeCurrencies,
        excludedTokenIds: (multiSwapPlan?.steps ?? []).map((s) => s.tokenId),
        fallbackToken: tokensById[networkConfig.usdmTokenId],
      })
      if (!feeToken) return undefined
      const estimateUsd = NETWORK_FEE_USD_PER_STEP_ESTIMATE.multipliedBy(stepCount)
      // The estimate is in USD; express it in the fee token's units.
      const priceUsd = new BigNumber(feeToken.priceUsd ?? 1)
      const amountInToken = priceUsd.gt(0) ? estimateUsd.dividedBy(priceUsd) : estimateUsd
      return {
        token: feeToken,
        amount: amountInToken,
        maxAmount: amountInToken.multipliedBy(NETWORK_FEE_MAX_MULTIPLIER),
      }
    }
    if (!singleQuote) return undefined
    const { feeCurrency, maxFeeAmount, estimatedFeeAmount } = getFeeCurrencyAndAmounts(
      singleQuote.preparedTransactions
    )
    return feeCurrency && estimatedFeeAmount
      ? { token: feeCurrency, amount: estimatedFeeAmount, maxAmount: maxFeeAmount }
      : undefined
  }, [
    isVirtualDolares,
    multiSwapPlan,
    multiSwapQuote.loading,
    availableFeeCurrencies,
    tokensById,
    singleQuote,
  ])

  const appFee: AppFeeAmount | undefined = useMemo(() => {
    if (isVirtualDolares) {
      if (multiSwapQuote.loading || !multiSwapQuote.aggregateAppFeeUsd.gt(0)) return undefined
      const withFee = multiSwapQuote.perStepQuotes.filter((q) => q.appFeePercentageIncludedInPrice)
      const percentage = withFee.length
        ? withFee
            .reduce((sum, q) => sum.plus(q.appFeePercentageIncludedInPrice ?? 0), new BigNumber(0))
            .dividedBy(withFee.length)
        : new BigNumber(0)
      const usdm = tokensById[networkConfig.usdmTokenId]
      return usdm
        ? { amount: multiSwapQuote.aggregateAppFeeUsd, token: usdm, percentage }
        : undefined
    }
    if (!singleQuote || !fromToken) return undefined
    const percentage = new BigNumber(singleQuote.appFeePercentageIncludedInPrice || 0)
    if (!percentage.gt(0)) return undefined
    return {
      amount: parsedAmount.multipliedBy(percentage).dividedBy(100),
      token: fromToken,
      percentage,
    }
  }, [isVirtualDolares, multiSwapQuote, singleQuote, fromToken, parsedAmount, tokensById])

  // Network fee in the user's local currency, for "Tarifa de red ≈ COP$12".
  const networkFeeLocal = useMemo(
    () =>
      networkFee
        ? convertTokenToLocalAmount({
            tokenAmount: networkFee.amount,
            tokenInfo: networkFee.token,
            usdToLocalRate,
          })
        : null,
    [networkFee, usdToLocalRate]
  )

  // Rate limit countdown from the service envelope (Retry-After seconds).
  const squidEnvelope =
    extractSquidEnvelope(fetchSwapQuoteError) ?? extractSquidEnvelope(multiSwapQuote.error)
  const [rateLimitCountdown, setRateLimitCountdown] = useState<number | null>(null)
  useEffect(() => {
    if (
      squidEnvelope?.error === 'squid_rate_limited' &&
      typeof squidEnvelope.retry_after_seconds === 'number' &&
      squidEnvelope.retry_after_seconds > 0
    ) {
      setRateLimitCountdown(squidEnvelope.retry_after_seconds)
    } else {
      setRateLimitCountdown(null)
    }
  }, [squidEnvelope?.error, squidEnvelope?.retry_after_seconds])
  useEffect(() => {
    if (rateLimitCountdown === null) return
    if (rateLimitCountdown <= 0) {
      setRateLimitCountdown(null)
      refresh()
      return
    }
    const id = setTimeout(() => setRateLimitCountdown((n) => (n === null ? null : n - 1)), 1000)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rateLimitCountdown])

  const quoteError = isVirtualDolares ? multiSwapQuote.error : fetchSwapQuoteError
  const isTransientUpstreamError = !!quoteError?.message?.includes(SWAP_UPSTREAM_TRANSIENT_ERROR)

  const swapValueUsd = isVirtualDolares
    ? parsedAmount
    : fromToken?.priceUsd
      ? parsedAmount.multipliedBy(fromToken.priceUsd)
      : new BigNumber(0)

  const minAmount = useMemo(() => {
    const priceUsd = isVirtualDolares ? new BigNumber(1) : fromToken?.priceUsd
    if (!priceUsd || !priceUsd.gt(0)) return null
    const decimals = isPesosToken(fromTokenId) ? 0 : 2
    return new BigNumber(MIN_SWAP_USD)
      .dividedBy(priceUsd)
      .decimalPlaces(decimals, BigNumber.ROUND_UP)
  }, [isVirtualDolares, fromToken?.priceUsd, fromTokenId])

  const issue: SwapAmountIssue | null = (() => {
    if (isVirtualDolares && multiSwapQuote.marketPaused) {
      return { kind: 'paused', endsAt: copFxWeekendPauseEndsAt() }
    }
    if (!parsedAmount.gt(0)) return null
    const overBalance = isVirtualDolares
      ? !!multiSwapPlan && multiSwapPlan.shortfall.gt(0)
      : parsedAmount.gt(fromTokenBalance)
    if (overBalance) return { kind: 'overBalance', balance: fromTokenBalance }
    if (minAmount && swapValueUsd.gt(0) && swapValueUsd.lt(MIN_SWAP_USD)) {
      return { kind: 'belowMin', minAmount }
    }
    if (!isConnected && (quoteError || (!loading && receiveAmount === null))) {
      return { kind: 'offline' }
    }
    if (rateLimitCountdown !== null && rateLimitCountdown > 0) {
      return { kind: 'rateLimited', seconds: rateLimitCountdown }
    }
    if (singleQuote?.preparedTransactions.type === 'need-decrease-spend-amount-for-gas') {
      return {
        kind: 'feeShort',
        decreasedSpendAmount: singleQuote.preparedTransactions.decreasedSpendAmount,
      }
    }
    if (singleQuote?.preparedTransactions.type === 'not-enough-balance-for-gas') {
      return {
        kind: 'feeMissing',
        feeTokens: singleQuote.preparedTransactions.feeCurrencies.map((c) => c.symbol),
      }
    }
    if (loading) return null
    if (isVirtualDolares) {
      const hasPlan = !!multiSwapPlan && multiSwapPlan.steps.length > 0
      if (isNoGoodPriceError(multiSwapQuote.error)) return { kind: 'noGoodPrice', maxAmount: null }
      if (multiSwapQuote.error || (hasPlan && multiSwapQuote.perStepQuotes.length === 0)) {
        return {
          kind: 'noPrice',
          pesos: unverifiedPesosHint(multiSwapQuote.error, fromToken?.tokenId, toToken?.tokenId),
        }
      }
      return null
    }
    if (isNoGoodPriceError(fetchSwapQuoteError)) {
      return {
        kind: 'noGoodPrice',
        maxAmount: suggestedSmallerAmount(fetchSwapQuoteError, fromToken),
      }
    }
    if (fetchSwapQuoteError) {
      return {
        kind: 'noPrice',
        pesos: unverifiedPesosHint(fetchSwapQuoteError, fromToken?.tokenId, toToken?.tokenId),
      }
    }
    return null
  })()

  const canContinue =
    !!fromToken &&
    !!toToken &&
    parsedAmount.gt(0) &&
    !loading &&
    !issue &&
    (isVirtualDolares
      ? !!multiSwapPlan && multiSwapPlan.steps.length > 0 && receiveAmount !== null
      : singleQuote?.preparedTransactions.type === 'possible' && !isTransientUpstreamError)

  function refresh() {
    if (isVirtualDolares) {
      multiSwapQuote.refresh()
      return
    }
    fetchQuote()
  }

  return {
    fromToken,
    toToken,
    quoteToToken,
    fromTokenBalance,
    isVirtualDolares,
    parsedAmount,
    quote: singleQuote,
    noQuoteForPair: !!fetchSwapQuoteError?.message.includes(NO_QUOTE_ERROR_MESSAGE),
    multiSwapPlan,
    multiSwapQuote,
    loading,
    receiveAmount,
    networkFee,
    networkFeeLocal,
    appFee,
    slippagePercentage,
    issue,
    canContinue,
    refresh,
    tokensById,
  }
}
