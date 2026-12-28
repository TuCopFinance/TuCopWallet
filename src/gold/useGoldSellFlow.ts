import BigNumber from 'bignumber.js'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
import { useEffect, useMemo, useRef, useState } from 'react'
import { xaut0TokenSelector } from 'src/gold/selectors'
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
import { SwapFeeAmount } from 'src/swap/types'
import {
  FETCH_UPDATED_QUOTE_DEBOUNCE_TIME,
  SwapAmountIssue,
  lossToAccept,
  pesosUnavailableHint,
  refusalIssue,
} from 'src/swap/useSwapFlow'
import { useLossAcceptance } from 'src/swap/useLossAcceptance'
import { extractSquidEnvelope } from 'src/swap/useSwapQuote'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesWithPositiveBalancesSelector } from 'src/tokens/selectors'
import Logger from 'src/utils/Logger'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import { isNoGoodPriceError, lossOffer } from 'src/swap/quoteGuards'

const TAG = 'gold/useGoldSellFlow'

interface Args {
  // Token the user receives (COPm, or USDT for Dólares).
  toTokenId: string
  // Ounces, processing format ("0.001019").
  xautAmount: string
  balance?: BigNumber
  // Skip the debounce (review and receive steps quote right away).
  immediate?: boolean
}

// Quote, fee and the one blocking issue for selling `xautAmount` ounces into
// `toTokenId`. Shared by the sell steps so they show the same numbers.
export function useGoldSellFlow({ toTokenId, xautAmount, balance, immediate = false }: Args) {
  const xaut0Token = useSelector(xaut0TokenSelector)
  const toToken = useTokenInfo(toTokenId)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const feeCurrenciesWithBalance = useSelector((state) =>
    feeCurrenciesWithPositiveBalancesSelector(state, networkConfig.defaultNetworkId)
  )
  const { isConnected } = useConnectivityState()

  const parsedOunces = useMemo(() => {
    const value = new BigNumber(xautAmount || 0)
    return value.isFinite() && value.gt(0) ? value : new BigNumber(0)
  }, [xautAmount])
  const overBalance = !!balance && parsedOunces.gt(balance)

  const { getQuote } = useGoldQuote()
  const [result, setResult] = useState<{ key: string; value: GoldQuoteResult } | null>(null)
  const [error, setError] = useState<{ key: string; value: Error } | null>(null)
  const [fetching, setFetching] = useState(false)
  const [nonce, setNonce] = useState(0)
  const requestId = useRef(0)

  const baseKey = `${toTokenId}:${parsedOunces.toString()}`
  const offerSource = error?.key.startsWith(`${baseKey}|`) ? error : null
  const offer =
    !offerSource || fetching
      ? null
      : lossOffer(offerSource.value, xaut0Token, toToken, parsedOunces, DEFAULT_SLIPPAGE_PERCENTAGE)
  const acceptance = useLossAcceptance(baseKey, offer, offerSource)
  const acceptedBps = acceptance.accepted?.totalBps

  const key = `${baseKey}|${acceptedBps ?? ''}`
  const quoteMatches = result?.key === key
  const errorMatches = error?.key === key
  const noFeeCurrency = feeCurrenciesWithBalance.length === 0

  useEffect(() => {
    if (!toToken || !parsedOunces.gt(0) || overBalance || noFeeCurrency) return
    const id = ++requestId.current
    const timer = setTimeout(
      () => {
        setFetching(true)
        getQuote({
          fromToken: xaut0Token,
          toToken,
          amount: parsedOunces,
          direction: 'sell',
          acceptedLossBps: acceptedBps,
        })
          .then((value) => {
            if (id !== requestId.current) return
            if (value) setResult({ key, value })
            else setError({ key, value: new Error('gold_quote_empty') })
          })
          .catch((e: Error) => {
            if (id !== requestId.current) return
            Logger.warn(TAG, 'Gold sell quote failed', e?.name)
            setError({ key, value: e })
          })
          .finally(() => {
            if (id === requestId.current) setFetching(false)
          })
      },
      immediate ? 0 : FETCH_UPDATED_QUOTE_DEBOUNCE_TIME
    )
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toToken?.tokenId, key, nonce, overBalance, noFeeCurrency])

  const quote = quoteMatches ? result.value : null
  const quoteError = errorMatches ? error.value : null
  const loading =
    parsedOunces.gt(0) &&
    !overBalance &&
    !noFeeCurrency &&
    (fetching || (!quoteMatches && !errorMatches))

  const receiveAmount: BigNumber | null =
    quote && toToken ? new BigNumber(quote.quote.toAmount).shiftedBy(-toToken.decimals) : null

  const networkFee: SwapFeeAmount | undefined = useMemo(() => {
    if (!quote) return undefined
    const { feeCurrency, estimatedFeeAmount, maxFeeAmount } = getFeeCurrencyAndAmounts(
      quote.preparedTransactions
    )
    return feeCurrency && estimatedFeeAmount
      ? { token: feeCurrency, amount: estimatedFeeAmount, maxAmount: maxFeeAmount }
      : undefined
  }, [quote])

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

  const issue: SwapAmountIssue | null = (() => {
    if (!parsedOunces.gt(0)) return null
    if (overBalance && balance) return { kind: 'overBalance', balance }
    // Without any fee coin there is nothing to estimate the fee with, so no amount.
    if (noFeeCurrency) return { kind: 'feeMissing', feeTokens: [] }
    if (loading) return null
    const feeTokens = feeCurrenciesWithBalance.map((c) => c.symbol)
    if (quoteError instanceof GoldNotEnoughForFeeError) {
      return { kind: 'feeMissing', feeTokens, shortfall: quoteError.shortfall }
    }
    if (quoteError instanceof GoldLowerAmountForFeeError) {
      return { kind: 'feeMissing', feeTokens }
    }
    if (!isConnected && (quoteError || !receiveAmount)) return { kind: 'offline' }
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
        maxAmount: null,
        pesos: pesosUnavailableHint(networkConfig.xaut0TokenId, toTokenId),
        changed: acceptance.changed,
      }
    }
    // Selling counts in ounces, so no "try up to" in the received currency.
    const refusal = refusalIssue(quoteError, undefined, toTokenId)
    if (refusal) return refusal
    if (isNoGoodPriceError(quoteError)) return { kind: 'noGoodPrice', maxAmount: null }
    if (quoteError) {
      return {
        kind: 'noPrice',
        pesos: pesosUnavailableHint(networkConfig.xaut0TokenId, toTokenId),
      }
    }
    if (!receiveAmount) return { kind: 'noPrice' }
    return null
  })()

  const canContinue = parsedOunces.gt(0) && !loading && !issue && !!receiveAmount

  function refresh() {
    setResult(null)
    setError(null)
    setNonce((n) => n + 1)
  }

  return {
    xaut0Token,
    toToken,
    parsedOunces,
    quote,
    loading,
    receiveAmount,
    networkFee,
    networkFeeLocal,
    slippagePercentage: DEFAULT_SLIPPAGE_PERCENTAGE,
    issue,
    canContinue,
    canReview: canContinue || issue?.kind === 'acceptLoss',
    lossToAccept: lossToAccept(issue, acceptance.accepted, quote?.quote.priceCost),
    lossAccepted: !!acceptance.accepted,
    acceptLoss: acceptance.accept,
    unacceptLoss: acceptance.unaccept,
    quoteStamp: result as unknown,
    refresh,
  }
}
