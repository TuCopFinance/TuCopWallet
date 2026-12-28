import BigNumber from 'bignumber.js'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  buildDolaresVirtualToken,
  DOLARES_VIRTUAL_TOKEN_ID,
  MULTI_SWAP_SLIPPAGE_PERCENTAGE,
  planSpend,
  useDollarBalanceSnapshots,
  useMultiSwapQuote,
} from 'src/dollarsSpend'
import { MIN_AMOUNT_USD, MIN_COPM_AMOUNT } from 'src/gold/consts'
import { xaut0TokenSelector } from 'src/gold/selectors'
import { XAUT0_DECIMALS } from 'src/gold/types'
import {
  DEFAULT_SLIPPAGE_PERCENTAGE,
  GoldLowerAmountForFeeError,
  GoldNotEnoughForFeeError,
  GoldQuoteResult,
  useGoldQuote,
} from 'src/gold/useGoldQuote'
import { useConnectivityState } from 'src/lib/connectivity/useConnectivityState'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'
import { pickDisplayFeeCurrency } from 'src/swap/getDisplayFeeCurrency'
import { SwapFeeAmount } from 'src/swap/types'
import {
  FETCH_UPDATED_QUOTE_DEBOUNCE_TIME,
  SwapAmountIssue,
  lossToAccept,
  suggestedSmallerAmount,
  pesosUnavailableHint,
  refusalIssue,
} from 'src/swap/useSwapFlow'
import { useLossAcceptance } from 'src/swap/useLossAcceptance'
import { extractSquidEnvelope } from 'src/swap/useSwapQuote'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import Logger from 'src/utils/Logger'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import { isNoGoodPriceError, lossOffer } from 'src/swap/quoteGuards'

const TAG = 'gold/useGoldBuyFlow'

// Same per-leg estimate as Cambiar's Dolares path (no single prepared tx).
const NETWORK_FEE_USD_PER_STEP_ESTIMATE = new BigNumber(0.02)
const NETWORK_FEE_MAX_MULTIPLIER = 1.5

export function useDolaresPayToken(): TokenBalance {
  const snapshots = useDollarBalanceSnapshots()
  return useMemo(
    () =>
      buildDolaresVirtualToken({ snapshots, networkId: networkConfig.defaultNetworkId }) ??
      ({
        tokenId: DOLARES_VIRTUAL_TOKEN_ID,
        address: null,
        networkId: networkConfig.defaultNetworkId,
        symbol: 'Dolares',
        name: 'Dolares',
        decimals: 2,
        balance: new BigNumber(0),
        priceUsd: new BigNumber(1),
        lastKnownPriceUsd: new BigNumber(1),
        priceFetchedAt: Date.now(),
      } as TokenBalance),
    [snapshots]
  )
}

interface Args {
  fromTokenId: string
  // Processing format ("1234.5").
  amount: string
}

// Quote, fee and the one blocking issue for buying gold with `amount` of
// Pesos or Dólares. Shared by the amount step and the review so both show
// the same numbers.
export function useGoldBuyFlow({ fromTokenId, amount }: Args) {
  const isVirtualDolares = fromTokenId === DOLARES_VIRTUAL_TOKEN_ID
  const xaut0Token = useSelector(xaut0TokenSelector)
  const pesosToken = useTokenInfo(isVirtualDolares ? undefined : fromTokenId)
  const dolaresToken = useDolaresPayToken()
  const fromToken: TokenBalance | undefined = isVirtualDolares ? dolaresToken : pesosToken
  const dollarSnapshots = useDollarBalanceSnapshots()
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const { isConnected } = useConnectivityState()
  const tokensById = useSelector((state) =>
    tokensByIdSelector(state, [networkConfig.defaultNetworkId])
  )
  const availableFeeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, networkConfig.defaultNetworkId)
  )

  const parsedAmount = useMemo(() => {
    const value = new BigNumber(amount || 0)
    return value.isFinite() && value.gt(0) ? value : new BigNumber(0)
  }, [amount])
  const balance = fromToken?.balance ?? new BigNumber(0)

  // Pesos path: one quote, fetched 500 ms after the last keystroke.
  const { getQuote } = useGoldQuote()
  const [result, setResult] = useState<{ amount: string; value: GoldQuoteResult } | null>(null)
  const [error, setError] = useState<{ amount: string; value: Error } | null>(null)
  const [fetching, setFetching] = useState(false)
  const [nonce, setNonce] = useState(0)
  const requestId = useRef(0)

  const offerSource =
    !isVirtualDolares && error?.amount.startsWith(`${parsedAmount}|`) ? error : null
  const offer =
    !offerSource || fetching
      ? null
      : lossOffer(
          offerSource.value,
          fromToken,
          xaut0Token,
          parsedAmount,
          DEFAULT_SLIPPAGE_PERCENTAGE
        )
  const acceptance = useLossAcceptance(`${fromTokenId}|${parsedAmount}`, offer, offerSource)
  const acceptedBps = acceptance.accepted?.totalBps

  const amountKey = `${parsedAmount}|${acceptedBps ?? ''}`
  const quoteMatches = result?.amount === amountKey
  const errorMatches = error?.amount === amountKey

  useEffect(() => {
    if (isVirtualDolares || !fromToken || !parsedAmount.gt(0) || parsedAmount.gt(balance)) return
    const id = ++requestId.current
    const timer = setTimeout(() => {
      setFetching(true)
      getQuote({
        fromToken,
        toToken: xaut0Token,
        amount: parsedAmount,
        direction: 'buy',
        acceptedLossBps: acceptedBps,
      })
        .then((value) => {
          if (id !== requestId.current) return
          if (value) setResult({ amount: amountKey, value })
          else setError({ amount: amountKey, value: new Error('gold_quote_empty') })
        })
        .catch((e: Error) => {
          if (id !== requestId.current) return
          Logger.warn(TAG, 'Gold buy quote failed', e?.name)
          setError({ amount: amountKey, value: e })
        })
        .finally(() => {
          if (id === requestId.current) setFetching(false)
        })
    }, FETCH_UPDATED_QUOTE_DEBOUNCE_TIME)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVirtualDolares, fromToken?.tokenId, amountKey, nonce])

  // Dólares path: split over the dollar tokens, one quote per leg.
  const multiSwapPlan = useMemo(() => {
    if (!isVirtualDolares || parsedAmount.lte(0)) return null
    return planSpend({ requestedUsd: parsedAmount, balances: dollarSnapshots })
  }, [isVirtualDolares, parsedAmount, dollarSnapshots])
  const multiSwapQuote = useMultiSwapQuote(
    multiSwapPlan?.steps ?? [],
    xaut0Token.tokenId,
    XAUT0_DECIMALS
  )

  const quote = quoteMatches ? result.value : null
  const quoteError = isVirtualDolares ? multiSwapQuote.error : errorMatches ? error.value : null
  const loading = isVirtualDolares
    ? multiSwapQuote.loading
    : parsedAmount.gt(0) &&
      !parsedAmount.gt(balance) &&
      (fetching || (!quoteMatches && !errorMatches))

  const receiveOunces: BigNumber | null = isVirtualDolares
    ? multiSwapQuote.totalOutToken.gt(0)
      ? multiSwapQuote.totalOutToken
      : null
    : quote
      ? new BigNumber(quote.quote.toAmount).shiftedBy(-XAUT0_DECIMALS)
      : null

  const networkFee: SwapFeeAmount | undefined = useMemo(() => {
    if (isVirtualDolares) {
      const steps = multiSwapPlan?.steps.length ?? 0
      if (multiSwapQuote.loading || steps === 0) return undefined
      const feeToken = pickDisplayFeeCurrency({
        availableFeeCurrencies,
        excludedTokenIds: (multiSwapPlan?.steps ?? []).map((s) => s.tokenId),
        fallbackToken: tokensById[networkConfig.usdmTokenId],
      })
      if (!feeToken) return undefined
      const priceUsd = new BigNumber(feeToken.priceUsd ?? 1)
      const estimateUsd = NETWORK_FEE_USD_PER_STEP_ESTIMATE.multipliedBy(steps)
      const amountInToken = priceUsd.gt(0) ? estimateUsd.dividedBy(priceUsd) : estimateUsd
      return {
        token: feeToken,
        amount: amountInToken,
        maxAmount: amountInToken.multipliedBy(NETWORK_FEE_MAX_MULTIPLIER),
      }
    }
    if (!quote) return undefined
    const { feeCurrency, estimatedFeeAmount, maxFeeAmount } = getFeeCurrencyAndAmounts(
      quote.preparedTransactions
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
    quote,
  ])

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

  const squidEnvelope = extractSquidEnvelope(quoteError ?? undefined)
  const minAmount = isVirtualDolares ? new BigNumber(0.01) : new BigNumber(MIN_COPM_AMOUNT)
  const belowMin = isVirtualDolares
    ? parsedAmount.lt(MIN_AMOUNT_USD)
    : parsedAmount.lt(MIN_COPM_AMOUNT)

  const issue: SwapAmountIssue | null = (() => {
    if (!parsedAmount.gt(0)) return null
    const overBalance = isVirtualDolares
      ? !!multiSwapPlan && multiSwapPlan.shortfall.gt(0)
      : parsedAmount.gt(balance)
    if (overBalance) return { kind: 'overBalance', balance }
    if (belowMin) return { kind: 'belowMin', minAmount }
    if (loading) return null
    if (quoteError instanceof GoldLowerAmountForFeeError) {
      return { kind: 'feeShort', decreasedSpendAmount: quoteError.decreasedSpendAmount }
    }
    if (quoteError instanceof GoldNotEnoughForFeeError) {
      return {
        kind: 'feeMissing',
        feeTokens: availableFeeCurrencies.map((c) => c.symbol),
        shortfall: quoteError.shortfall,
      }
    }
    if (!isConnected && (quoteError || receiveOunces === null)) return { kind: 'offline' }
    if (
      squidEnvelope?.error === 'squid_rate_limited' &&
      typeof squidEnvelope.retry_after_seconds === 'number' &&
      squidEnvelope.retry_after_seconds > 0
    ) {
      return { kind: 'rateLimited', seconds: squidEnvelope.retry_after_seconds }
    }
    if (offer && errorMatches) {
      return {
        kind: 'acceptLoss',
        offer,
        maxAmount: suggestedSmallerAmount(quoteError, fromToken, parsedAmount),
        pesos: pesosUnavailableHint(fromToken?.tokenId, networkConfig.xaut0TokenId),
        changed: acceptance.changed,
      }
    }
    const refusal = refusalIssue(
      quoteError,
      isVirtualDolares ? undefined : fromToken,
      networkConfig.xaut0TokenId,
      parsedAmount
    )
    if (refusal) return refusal
    if (isNoGoodPriceError(quoteError)) {
      return {
        kind: 'noGoodPrice',
        maxAmount: isVirtualDolares
          ? null
          : suggestedSmallerAmount(quoteError, fromToken, parsedAmount),
      }
    }
    if (quoteError) {
      return {
        kind: 'noPrice',
        pesos: pesosUnavailableHint(fromToken?.tokenId, networkConfig.xaut0TokenId),
      }
    }
    if (isVirtualDolares && multiSwapPlan?.steps.length && !multiSwapQuote.perStepQuotes.length) {
      return { kind: 'noPrice' }
    }
    return null
  })()

  const canContinue = !!fromToken && parsedAmount.gt(0) && !loading && !issue && !!receiveOunces

  // A stamp that changes with every fresh quote, so the review can tell a
  // re-quote landed.
  const quoteStamp: unknown = isVirtualDolares ? multiSwapQuote.perStepQuotes : result

  function refresh() {
    if (isVirtualDolares) {
      multiSwapQuote.refresh()
      return
    }
    setResult(null)
    setError(null)
    setNonce((n) => n + 1)
  }

  return {
    fromToken,
    xaut0Token,
    isVirtualDolares,
    parsedAmount,
    quote,
    multiSwapPlan,
    multiSwapQuote,
    loading,
    receiveOunces,
    networkFee,
    networkFeeLocal,
    slippagePercentage: isVirtualDolares
      ? MULTI_SWAP_SLIPPAGE_PERCENTAGE
      : DEFAULT_SLIPPAGE_PERCENTAGE,
    issue,
    canContinue,
    canReview: canContinue || issue?.kind === 'acceptLoss',
    lossToAccept: lossToAccept(issue, acceptance.accepted, quote?.quote.priceCost),
    lossAccepted: !!acceptance.accepted,
    acceptLoss: acceptance.accept,
    unacceptLoss: acceptance.unaccept,
    quoteStamp,
    refresh,
  }
}
