import { canOfferActivation } from 'src/swap/activation/eligibility'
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
import { useConnectivityState } from 'src/lib/connectivity/useConnectivityState'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import type { FeeShortfall } from 'src/tokens/feeMissingText'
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
import { SWAP_LOSS_TIERS, SWAP_PRICE_LIMITS } from 'src/swap/priceLimits'
import {
  isNoGoodPriceError,
  LossOffer,
  SwapPriceCost,
  lossOffer,
  noGoodPriceMaxSellAmount,
  quoteRefusalDetail,
} from 'src/swap/quoteGuards'
import { useLossAcceptance } from 'src/swap/useLossAcceptance'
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
// number. A new quote still decides whether it works. Only offered when it is
// below what was asked: a very small amount can be refused because fixed costs
// weigh more on it, and then a smaller one does worse.
export function suggestedSmallerAmount(
  error: unknown,
  token: { tokenId: string; decimals: number } | undefined,
  requested?: BigNumber
): BigNumber | null {
  const raw = noGoodPriceMaxSellAmount(error)
  if (!raw || !token) return null
  const whole = new BigNumber(raw).shiftedBy(-token.decimals)
  const step = isPesosToken(token.tokenId) ? (whole.gte(1000) ? 1000 : 1) : whole.gte(10) ? 1 : 0.01
  const rounded = whole.div(step).integerValue(BigNumber.ROUND_DOWN).times(step)
  if (!rounded.gt(0) || (requested && !rounded.lt(requested))) return null
  return rounded
}

// A quote with Pesos failed (no route, every provider down, or no price to
// check): say Pesos are not available now, and offer Dólares only where
// this same screen can use them instead.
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

function dollarsHintText(t: TFunction, hint: PesosUnavailableHint | undefined): string {
  // Refusals offer Dolares only where this screen can pay with them.
  return hint === 'tryDollars' ? ` ${t('pesosUnavailable.tryDollars')}` : ''
}

// The issue the backend's own refusal reason calls for, or null to keep
// today's handling. Nothing here is guessed from the amount or the time.
export function refusalIssue(
  error: unknown,
  sellToken: { tokenId: string; decimals: number } | undefined,
  buyTokenId: string | undefined,
  requested?: BigNumber
): SwapAmountIssue | null {
  const detail = quoteRefusalDetail(error)
  if (!detail) return null
  const pesos = pesosUnavailableHint(sellToken?.tokenId, buyTokenId)
  if (detail === 'amount_too_large' || detail === 'loss_too_large') {
    return {
      kind: 'noGoodPrice',
      maxAmount: suggestedSmallerAmount(error, sellToken, requested),
      tooLarge: detail === 'amount_too_large' ? 'amount' : 'loss',
      pesos,
    }
  }
  if (detail === 'no_price') return { kind: 'noPrice', detail: 'noPrice' }
  return { kind: 'noPrice', detail: 'providerFailure', pesos }
}

// What a flow hands its screens about the loss to accept: the offer while
// it is not accepted, the accepted one while its quote is still over 5%.
export function lossToAccept(
  issue: SwapAmountIssue | null,
  accepted: LossOffer | null,
  quoteCost: SwapPriceCost | null | undefined
): LossOffer | null {
  if (issue?.kind === 'acceptLoss') return issue.offer
  if (!accepted) return null
  // The row the person sees decides: at 5% or less nothing is left to accept.
  if (quoteCost?.measured && new BigNumber(quoteCost.percent).lte(SWAP_LOSS_TIERS.acceptPercent)) {
    return null
  }
  return accepted
}

// The no-good-price line. With a real "try up to" amount the screens show
// tooLargeNow with that link instead.
export function noGoodPriceText(t: TFunction, issue: SwapAmountIssue): string {
  if (issue.kind !== 'noGoodPrice' || !issue.tooLarge) return t('swapFlow.amount.noGoodPrice')
  const refused = t(
    issue.tooLarge === 'loss' ? 'swapFlow.amount.lossTooLarge' : 'swapFlow.amount.tooLargeNow'
  )
  const base = issue.maxAmount ? refused : `${refused} ${t('swapFlow.amount.tryAnother')}`
  return `${base}${dollarsHintText(t, issue.pesos)}`
}

export function noPriceText(
  t: TFunction,
  issue: SwapAmountIssue,
  noPriceKey: 'swapFlow.amount.noPrice' | 'goldFlow.sell.noPrice' = 'swapFlow.amount.noPrice'
): string {
  const hint = issue.kind === 'noPrice' ? issue.pesos : undefined
  const detail = issue.kind === 'noPrice' ? issue.detail : undefined
  if (detail === 'noPrice') return t(noPriceKey)
  if (detail === 'providerFailure') {
    if (!hint) return t(noPriceKey)
    return `${t('pesosUnavailable.plain')} ${t('pesosUnavailable.later')}${dollarsHintText(t, hint)}`
  }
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
  | { kind: 'overBalance'; balance: BigNumber }
  | { kind: 'belowMin'; minAmount: BigNumber }
  | { kind: 'feeShort'; decreasedSpendAmount: BigNumber }
  | { kind: 'feeMissing'; feeTokens: string[]; shortfall?: FeeShortfall }
  | { kind: 'offline' }
  | { kind: 'rateLimited'; seconds: number }
  // tooLarge: the backend said the amount is too large for what is available
  // now, or that the measured loss is over the stop (maxAmount only from its
  // real estimate).
  | {
      kind: 'noGoodPrice'
      maxAmount: BigNumber | null
      tooLarge?: 'amount' | 'loss'
      pesos?: PesosUnavailableHint
    }
  // detail: the backend said there is no price, or every provider failed.
  | { kind: 'noPrice'; pesos?: PesosUnavailableHint; detail?: 'noPrice' | 'providerFailure' }
  // Over the 5% stop and under 15%: the person may accept the loss on the
  // review. changed: it is worse than the one accepted before.
  | {
      kind: 'acceptLoss'
      offer: LossOffer
      maxAmount: BigNumber | null
      pesos?: PesosUnavailableHint
      changed: boolean
    }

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

  const offerActivation = useSelector(canOfferActivation)
  const { quote, refreshQuote, fetchSwapQuoteError, fetchingSwapQuote } = useSwapQuote({
    networkId: fromToken?.networkId || networkConfig.defaultNetworkId,
    slippagePercentage: maxSlippagePercentage,
    enableAppFee,
    offerActivation,
  })

  const offer =
    isVirtualDolares || fetchingSwapQuote
      ? null
      : lossOffer(fetchSwapQuoteError, fromToken, quoteToToken, parsedAmount, maxSlippagePercentage)
  const acceptance = useLossAcceptance(
    `${fromTokenId}|${toTokenId}|${parsedAmount.toString()}`,
    offer,
    fetchSwapQuoteError
  )
  const acceptedBps = acceptance.accepted?.totalBps

  const quoteMatches =
    !!quote &&
    !!fromToken &&
    !!quoteToToken &&
    quote.fromTokenId === fromToken.tokenId &&
    quote.toTokenId === quoteToToken.tokenId &&
    quote.swapAmount.eq(parsedAmount) &&
    quote.acceptedLossBps === acceptedBps

  const fetchQuote = () => {
    if (isVirtualDolares || !fromToken || !quoteToToken || !parsedAmount.gt(0)) return
    refreshQuote(
      fromToken,
      quoteToToken,
      { [Field.FROM]: parsedAmount, [Field.TO]: new BigNumber(0) },
      Field.FROM,
      acceptedBps
    ).catch((error) => {
      Logger.warn(TAG, 'Swap quote refresh failed', error)
    })
  }

  useEffect(() => {
    if (quoteMatches) return
    const timer = setTimeout(fetchQuote, FETCH_UPDATED_QUOTE_DEBOUNCE_TIME)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    fromToken?.tokenId,
    quoteToToken?.tokenId,
    parsedAmount.toString(),
    quoteMatches,
    acceptedBps,
  ])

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
    // Before activation this is the reserve held for the batch: an upper
    // estimate, so Pagas never shows less than what is paid.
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
        shortfall: singleQuote.preparedTransactions.shortfall,
      }
    }
    if (loading) return null
    if (isVirtualDolares) {
      const hasPlan = !!multiSwapPlan && multiSwapPlan.steps.length > 0
      const refusal = refusalIssue(multiSwapQuote.error, undefined, toToken?.tokenId)
      if (refusal) return refusal
      if (isNoGoodPriceError(multiSwapQuote.error)) return { kind: 'noGoodPrice', maxAmount: null }
      if (multiSwapQuote.error || (hasPlan && multiSwapQuote.perStepQuotes.length === 0)) {
        return {
          kind: 'noPrice',
          pesos: pesosUnavailableHint(fromToken?.tokenId, toToken?.tokenId),
        }
      }
      return null
    }
    if (offer) {
      return {
        kind: 'acceptLoss',
        offer,
        maxAmount: suggestedSmallerAmount(fetchSwapQuoteError, fromToken, parsedAmount),
        pesos: pesosUnavailableHint(fromToken?.tokenId, toToken?.tokenId),
        changed: acceptance.changed,
      }
    }
    const refusal = refusalIssue(fetchSwapQuoteError, fromToken, toToken?.tokenId, parsedAmount)
    if (refusal) return refusal
    if (isNoGoodPriceError(fetchSwapQuoteError)) {
      return {
        kind: 'noGoodPrice',
        maxAmount: suggestedSmallerAmount(fetchSwapQuoteError, fromToken, parsedAmount),
      }
    }
    if (fetchSwapQuoteError) {
      return {
        kind: 'noPrice',
        pesos: pesosUnavailableHint(fromToken?.tokenId, toToken?.tokenId),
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
    // The amount step may go on to the review, where the loss is accepted.
    canReview: canContinue || issue?.kind === 'acceptLoss',
    lossToAccept: lossToAccept(issue, acceptance.accepted, singleQuote?.priceCost),
    lossAccepted: !!acceptance.accepted,
    acceptLoss: acceptance.accept,
    unacceptLoss: acceptance.unaccept,
    refresh,
    tokensById,
  }
}
