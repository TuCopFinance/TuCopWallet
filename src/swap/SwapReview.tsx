import { useIsFocused } from '@react-navigation/native'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SwapEvents } from 'src/analytics/Events'
import { SwapShowInfoType } from 'src/analytics/Properties'
import BackButton from 'src/components/BackButton'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import AmountLineView from 'src/swap/AmountLine'
import { LossCheck, LossNotice, offerCostLabel } from 'src/swap/LossAcceptance'
import LineItemRow from 'src/components/LineItemRow'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import { executeMultiSwap, multiSwapCleared } from 'src/dollarsSpend'
import { inFlightSelector, stepsLeftToRetry } from 'src/dollarsSpend/selectors'
import TransactionFlowShell from 'src/dollarsSpend/TransactionFlowShell'
import InfoIcon from 'src/icons/status/InfoIcon'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import ExchangeDetailSheet from 'src/swap/ExchangeDetailSheet'
import { exchangeAmountLabel, localAmountLabel, priceCostLabel } from 'src/swap/exchangeFormat'
import { offerAtQuoteCost, showsPriceCost } from 'src/swap/quoteGuards'
import { finishExchange } from 'src/swap/finishExchange'
import { getSwapTxsAnalyticsProperties } from 'src/swap/getSwapTxsAnalyticsProperties'
import { currentSwapSelector, priceImpactWarningThresholdSelector } from 'src/swap/selectors'
import { ActivationFailure, swapCancel, swapStart, walletActivationStart } from 'src/swap/slice'
import { Field, UNISWAP_V4_PROVIDER } from 'src/swap/types'
import {
  exchangeTokenName,
  isDollarsToken,
  isPesosToken,
  useSwapFlowQuote,
  useSwapTokens,
  noGoodPriceText,
  noPriceText,
} from 'src/swap/useSwapFlow'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { v4 as uuidv4 } from 'uuid'

type Props = NativeStackScreenProps<StackParamList, Screens.SwapReview>

type Phase = 'review' | 'activating' | 'confirming' | 'expired'

// After activation the fresh quote is sent with no new tap only if it is not
// worse than what the person confirmed.
function activatedQuoteHolds(
  confirmedGuaranteed: string | null,
  confirmedRow: string | null,
  quote: { guaranteedBuyAmount?: string; priceCost?: { percent: string } | null } | null
) {
  const guaranteed = quote?.guaranteedBuyAmount
  const row = quote?.priceCost?.percent
  if (!confirmedGuaranteed || !guaranteed || !confirmedRow || !row) return false
  if (BigInt(guaranteed) < BigInt(confirmedGuaranteed)) return false
  return new BigNumber(row).lte(new BigNumber(confirmedRow).plus(0.1))
}

// Review step of Cambiar (s4-09 family). Re-quotes on mount and again on the
// CTA; when the value the user saw moved, it shows "Este valor venció"
// instead of sending the old quote.
export default function SwapReview({ route, navigation }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { fromTokenId, toTokenId, amount, origin, totalSteps = 3 } = route.params
  const flow = useSwapFlowQuote({ fromTokenId, toTokenId, amount })
  const { areSwapTokensShuffled } = useSwapTokens()
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const priceImpactWarningThreshold = useSelector(priceImpactWarningThresholdSelector)
  const currentSwap = useSelector(currentSwapSelector)
  const multiSwapInFlight = useSelector(inFlightSelector)
  const detailRef = useRef<BottomSheetModalRefType>(null)

  const [phase, setPhase] = useState<Phase>('review')
  const [requoteFailed, setRequoteFailed] = useState(false)
  const [swapId, setSwapId] = useState<string | null>(null)
  const [multiSwapPending, setMultiSwapPending] = useState(false)
  const [shownReceiveLabel, setShownReceiveLabel] = useState<string | null>(null)
  const [previousReceiveLabel, setPreviousReceiveLabel] = useState<string | null>(null)

  const swapStatus = swapId && currentSwap?.id === swapId ? currentSwap.status : null

  // One confirmation even when the wallet must be activated first: the same
  // press activates, asks the price again and sends, unless the price moved.
  const activation = useSelector((state) => state.swap.activation)
  const activationId = useRef<string | null>(null)
  const confirmedGuaranteed = useRef<string | null>(null)
  const confirmedRow = useRef<string | null>(null)
  const [activated, setActivated] = useState(false)
  const [activationFailure, setActivationFailure] = useState<ActivationFailure | null>(null)

  const receiveLabel = flow.receiveAmount
    ? exchangeAmountLabel(flow.quoteToToken, flow.receiveAmount)
    : null
  const quoteStamp = flow.isVirtualDolares
    ? flow.multiSwapQuote.perStepQuotes
    : flow.quote?.receivedAt

  // Remember what the user is looking at, so the CTA can tell whether the
  // fresh quote still says the same.
  useEffect(() => {
    if (phase === 'review' && receiveLabel && !flow.loading) setShownReceiveLabel(receiveLabel)
  }, [receiveLabel, flow.loading, phase])

  // After the CTA re-quote lands: same value -> send; moved -> expired.
  const pressedStamp = useRef<unknown>(null)
  useEffect(() => {
    if (phase !== 'activating' || !activation || activation.id !== activationId.current) return
    if (activation.status === 'done') {
      setActivated(true)
      pressedStamp.current = quoteStamp
      setPhase('confirming')
      flow.refresh()
    } else if (activation.status === 'failed') {
      setActivated(false)
      setActivationFailure(
        activation.reason === 'cancelled' ? null : (activation.reason ?? 'relay')
      )
      setPhase('review')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activation?.status, activation?.id, phase])

  useEffect(() => {
    if (phase !== 'confirming' || flow.loading || quoteStamp === pressedStamp.current) return
    const wasActivated = activated
    setActivated(false)
    if (!flow.canContinue || !receiveLabel) {
      setRequoteFailed(true)
      setPhase('review')
      return
    }
    if (wasActivated) {
      // Still not runnable in one transaction: stop, nothing signed.
      if (flow.quote?.needsActivation) {
        setActivationFailure('relay')
        setPhase('review')
        return
      }
      // Sent with no new tap only when the guaranteed amount is not lower and
      // the loss row is not more than 0.1 point higher than what was
      // confirmed. Anything unknown asks again.
      if (!activatedQuoteHolds(confirmedGuaranteed.current, confirmedRow.current, flow.quote)) {
        setPreviousReceiveLabel(shownReceiveLabel)
        setPhase('expired')
        return
      }
      submit()
      setPhase('review')
      return
    }
    // A quote that needs activation is never signed: show it for a press.
    if (flow.quote?.needsActivation) {
      setPhase('review')
      return
    }
    if (shownReceiveLabel && receiveLabel !== shownReceiveLabel) {
      setPreviousReceiveLabel(shownReceiveLabel)
      setPhase('expired')
      return
    }
    submit()
    setPhase('review')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, flow.loading, quoteStamp])

  // The multi-swap shell takes over once the saga starts.
  useEffect(() => {
    if (multiSwapInFlight && multiSwapPending) setMultiSwapPending(false)
  }, [multiSwapInFlight, multiSwapPending])
  useEffect(() => {
    if (!multiSwapPending) return
    const timer = setTimeout(() => setMultiSwapPending(false), 15_000)
    return () => clearTimeout(timer)
  }, [multiSwapPending])
  // Back from a cancelled PIN with nothing started: drop the spinner.
  const isFocused = useIsFocused()
  useEffect(() => {
    if (isFocused && !multiSwapInFlight) setMultiSwapPending(false)
  }, [isFocused])

  const fromName = exchangeTokenName(flow.fromToken)
  const toName = exchangeTokenName(flow.toToken)
  const amountLabel = exchangeAmountLabel(flow.fromToken, flow.parsedAmount)

  const priceCost = flow.quote?.priceCost
  const rowCost = flow.isVirtualDolares ? flow.multiSwapQuote.priceCost : priceCost
  const priceCostToken = rowCost?.side === 'buy' ? flow.quoteToToken : flow.fromToken

  const showPriceImpact =
    !!flow.quote?.estimatedPriceImpact &&
    new BigNumber(flow.quote.estimatedPriceImpact).gte(priceImpactWarningThreshold)
  const showMissingPriceImpact =
    !!flow.quote && !flow.quote.estimatedPriceImpact && flow.quote.provider !== UNISWAP_V4_PROVIDER

  useEffect(() => {
    const quote = flow.quote
    const fromToken = quote && flow.tokensById[quote.fromTokenId]
    const toToken = quote && flow.tokensById[quote.toTokenId]
    if (!(showPriceImpact || showMissingPriceImpact) || !quote || !fromToken || !toToken) return
    AppAnalytics.track(SwapEvents.swap_price_impact_warning_displayed, {
      toToken: toToken.address,
      toTokenId: toToken.tokenId,
      toTokenNetworkId: toToken.networkId,
      toTokenIsImported: !!toToken.isManuallyImported,
      fromToken: fromToken.address,
      fromTokenId: fromToken.tokenId,
      fromTokenNetworkId: fromToken.networkId,
      fromTokenIsImported: !!fromToken.isManuallyImported,
      amount: flow.parsedAmount.toString(),
      amountType: 'sellAmount',
      priceImpact: quote.estimatedPriceImpact,
      provider: quote.provider,
    })
  }, [showPriceImpact || showMissingPriceImpact])

  const pinReason = t('swapFlow.pin.purpose', { amount: amountLabel, token: toName })

  function submit() {
    if (flow.isVirtualDolares) {
      const settlementTokenId = flow.quoteToToken?.tokenId
      if (!flow.multiSwapPlan || flow.multiSwapPlan.shortfall.gt(0) || !settlementTokenId) return
      setMultiSwapPending(true)
      dispatch(
        executeMultiSwap({
          steps: flow.multiSwapPlan.steps,
          toTokenId: settlementTokenId,
          origin,
          pinReason,
        })
      )
      return
    }
    const quote = flow.quote
    const fromToken = quote && flow.tokensById[quote.fromTokenId]
    const toToken = quote && flow.tokensById[quote.toTokenId]
    if (
      !quote ||
      !fromToken ||
      !toToken ||
      quote.needsActivation ||
      quote.preparedTransactions.type !== 'possible'
    ) {
      return
    }

    const { estimatedPriceImpact, price, allowanceTarget, appFeePercentageIncludedInPrice } = quote
    AppAnalytics.track(SwapEvents.swap_review_submit, {
      toToken: toToken.address,
      toTokenId: toToken.tokenId,
      toTokenNetworkId: toToken.networkId,
      toTokenIsImported: !!toToken.isManuallyImported,
      fromToken: fromToken.address,
      fromTokenId: fromToken.tokenId,
      fromTokenNetworkId: fromToken.networkId,
      fromTokenIsImported: !!fromToken.isManuallyImported,
      amount: flow.parsedAmount.toString(),
      amountType: 'sellAmount',
      allowanceTarget,
      estimatedPriceImpact,
      price,
      appFeePercentageIncludedInPrice,
      provider: quote.provider,
      swapType: quote.swapType,
      web3Library: 'viem',
      ...getSwapTxsAnalyticsProperties(
        quote.preparedTransactions.transactions,
        fromToken.networkId,
        flow.tokensById
      ),
    })

    const id = uuidv4()
    setSwapId(id)
    dispatch(
      swapStart({
        swapId: id,
        origin,
        pinReason,
        quote: {
          preparedTransactions: getSerializablePreparedTransactions(
            quote.preparedTransactions.transactions
          ),
          receivedAt: quote.receivedAt,
          price: quote.price,
          appFeePercentageIncludedInPrice,
          provider: quote.provider,
          estimatedPriceImpact,
          allowanceTarget,
          swapType: quote.swapType,
          permit2: quote.permit2,
          batchCalls: quote.batchCalls,
        },
        userInput: {
          toTokenId: toToken.tokenId,
          fromTokenId: fromToken.tokenId,
          swapAmount: {
            [Field.FROM]: flow.parsedAmount.toString(),
            [Field.TO]: flow.receiveAmount?.toString() ?? '0',
          },
          updatedField: Field.FROM,
        },
        areSwapTokensShuffled,
      })
    )
  }

  const onPressCta = () => {
    if (phase === 'confirming' || phase === 'activating') return
    if (phase === 'expired') {
      setShownReceiveLabel(null)
      setPhase('review')
      flow.refresh()
      return
    }
    setRequoteFailed(false)
    setActivationFailure(null)
    setActivated(false)
    if (flow.quote?.needsActivation) {
      const id = uuidv4()
      activationId.current = id
      confirmedGuaranteed.current = flow.quote.guaranteedBuyAmount ?? null
      confirmedRow.current = flow.quote.priceCost?.percent ?? null
      setPhase('activating')
      dispatch(walletActivationStart({ id }))
      return
    }
    pressedStamp.current = quoteStamp
    setPhase('confirming')
    flow.refresh()
  }

  const onRetryQuote = () => {
    setRequoteFailed(false)
    setActivationFailure(null)
    flow.refresh()
  }

  // The price problem sits under the title, above the summary, with
  // Reintentar beside it: below the summary it fell under the buttons on a
  // 320 pt phone.
  const reviewNotice: { text: string; retry: boolean; testID: string } | null =
    flow.issue && !flow.loading && flow.issue.kind !== 'acceptLoss'
      ? {
          text:
            flow.issue.kind === 'offline'
              ? t('swapFlow.amount.offline')
              : flow.issue.kind === 'rateLimited'
                ? t('swapFlow.amount.rateLimited', { seconds: flow.issue.seconds })
                : flow.issue.kind === 'noGoodPrice'
                  ? noGoodPriceText(t, flow.issue)
                  : noPriceText(t, flow.issue),
          retry:
            flow.issue.kind !== 'rateLimited' &&
            !(flow.issue.kind === 'noGoodPrice' && flow.issue.tooLarge),
          testID: 'SwapReview/Issue',
        }
      : activationFailure && !flow.loading
        ? {
            text: t(
              activationFailure === 'pending_tx'
                ? 'swapFlow.activation.failedPending'
                : activationFailure === 'wallet_connect' || activationFailure === 'other_code'
                  ? 'swapFlow.activation.failedWallet'
                  : 'swapFlow.activation.failedRelay'
            ),
            retry: activationFailure === 'pending_tx' || activationFailure === 'relay',
            testID: 'SwapReview/ActivationFailed',
          }
        : requoteFailed && !flow.issue && !flow.loading
          ? {
              text: t('swapFlow.review.requoteFailed'),
              retry: true,
              testID: 'SwapReview/RequoteFailed',
            }
          : null

  const onCancel = () => {
    if (swapId) dispatch(swapCancel(swapId))
    finishExchange(origin)
  }

  // In-place states for the single swap. The Dolares multi-swap keeps its
  // progress / partial / pending sheets in TransactionFlowShell below.
  if (swapStatus === 'started') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="loading"
            title={t('swapFlow.progress.title', { from: fromName, to: toName })}
            subtitle={t('swapFlow.progress.keepOpen')}
            testID="SwapReview/Progress"
          />
        </View>
      </Screen>
    )
  }
  if (swapStatus === 'pending') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="info"
            title={t('swapFlow.inCourse.title')}
            subtitle={t('swapFlow.inCourse.body')}
            testID="SwapReview/InCourse"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={() => finishExchange(origin)}
            size={BtnSizes.FULL}
            testID="SwapReview/InCourse/Done"
          />
          <Button
            text={t('swapFlow.result.viewActivity')}
            onPress={() => finishExchange('activity')}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="SwapReview/InCourse/Activity"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }
  if (swapStatus === 'error') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="error"
            title={t('swapFlow.failed.title')}
            subtitle={t('swapFlow.failed.body')}
            testID="SwapReview/Failed"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('swapFlow.retry')}
            onPress={() => {
              setSwapId(null)
              setShownReceiveLabel(null)
              flow.refresh()
            }}
            size={BtnSizes.FULL}
            testID="SwapReview/Failed/Retry"
          />
          <Button
            text={t('cancel')}
            onPress={onCancel}
            type={BtnTypes.TERTIARY}
            size={BtnSizes.FULL}
            testID="SwapReview/Failed/Cancel"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  const isExpired = phase === 'expired'
  const busy =
    phase === 'confirming' || phase === 'activating' || !!multiSwapInFlight || multiSwapPending
  const needsActivation = !!flow.quote?.needsActivation && !isExpired
  const rowsLoading = flow.loading && phase !== 'confirming'
  const shownOffer =
    flow.lossToAccept && !isExpired ? offerAtQuoteCost(flow.lossToAccept, priceCost) : null
  const offerOnly = !!shownOffer && !flow.receiveAmount

  // "US$1 = COP$4.130": local value of one dollar in this quote.
  const dollarPrice = (() => {
    if (!flow.receiveAmount || !flow.parsedAmount.gt(0)) return null
    const fromIsPesos = isPesosToken(flow.fromToken?.tokenId)
    const toIsPesos = isPesosToken(flow.toToken?.tokenId)
    const fromIsDollars = isDollarsToken(flow.fromToken?.tokenId)
    const toIsDollars = isDollarsToken(flow.toToken?.tokenId)
    if (fromIsPesos && toIsDollars) return flow.parsedAmount.dividedBy(flow.receiveAmount)
    if (fromIsDollars && toIsPesos) return flow.receiveAmount.dividedBy(flow.parsedAmount)
    return null
  })()

  const feeIsFromToken =
    !!flow.networkFee &&
    (flow.networkFee.token?.tokenId === flow.fromToken?.tokenId ||
      (flow.isVirtualDolares && isDollarsToken(flow.networkFee.token?.tokenId)))
  const feeLabel = flow.quote?.needsActivation
    ? t('swapFlow.activation.feeLater')
    : flow.networkFeeLocal
      ? t('swapFlow.review.approx', {
          amount: localAmountLabel(localCurrencySymbol, flow.networkFeeLocal),
        })
      : undefined
  const feeTokenName = flow.networkFee ? exchangeTokenName(flow.networkFee.token) : ''
  const totalLabel = (() => {
    if (!feeIsFromToken || !flow.networkFee) return null
    return exchangeAmountLabel(flow.fromToken, flow.parsedAmount.plus(flow.networkFee.amount))
  })()

  const minReceive = (() => {
    if (!flow.receiveAmount) return null
    return flow.receiveAmount.multipliedBy(
      new BigNumber(1).minus(new BigNumber(flow.slippagePercentage).dividedBy(100))
    )
  })()

  const receiveValue = (() => {
    if (offerOnly) {
      if (!shownOffer?.receive) return undefined
      const atLeast = exchangeAmountLabel(flow.quoteToToken, shownOffer.receive)
      return isDollarsToken(flow.toToken?.tokenId) && !isDollarsToken(flow.fromToken?.tokenId)
        ? t('swapFlow.review.inDollars', { amount: atLeast })
        : atLeast
    }
    if (!receiveLabel) return undefined
    if (isDollarsToken(flow.toToken?.tokenId) && !isDollarsToken(flow.fromToken?.tokenId)) {
      return t('swapFlow.review.inDollars', { amount: receiveLabel })
    }
    return receiveLabel
  })()

  const receiveSub = (() => {
    if (isDollarsToken(flow.toToken?.tokenId) && flow.quoteToToken) {
      return (
        <View style={styles.subRow}>
          <TokenIcon token={flow.quoteToToken} size={IconSize.XXSMALL} />
          <Text style={styles.sub}>
            {t('swapFlow.review.arrivesAs', { symbol: flow.quoteToToken.symbol })}
          </Text>
        </View>
      )
    }
    if (isPesosToken(flow.toToken?.tokenId)) {
      return <Text style={styles.sub}>{t('swapFlow.review.inPesos')}</Text>
    }
    return null
  })()

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('review')}
      />
      <ScrollView contentContainerStyle={styles.contentContainer}>
        <StepProgress step={totalSteps} totalSteps={totalSteps} testID="SwapReview/StepProgress" />
        <View>
          <Text style={styles.title}>{t('swapFlow.review.title')}</Text>
          {!isExpired && <Text style={styles.subtitle}>{t('swapFlow.review.irreversible')}</Text>}
        </View>
        {reviewNotice && (
          <AmountLineView
            line={{
              kind: 'error',
              text: reviewNotice.text,
              action: reviewNotice.retry
                ? { label: t('swapFlow.retry'), onPress: onRetryQuote, testID: 'SwapReview/Retry' }
                : undefined,
            }}
            testID={reviewNotice.testID}
          />
        )}
        {!!flow.lossToAccept && !isExpired && (
          <LossNotice
            offer={offerAtQuoteCost(flow.lossToAccept, priceCost)}
            changed={flow.issue?.kind === 'acceptLoss' && flow.issue.changed}
            sellToken={flow.fromToken}
            buyToken={flow.quoteToToken}
            testID="SwapReview/Loss"
          />
        )}
        {needsActivation && !activationFailure && (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t('swapFlow.activation.notice')}
            testID="SwapReview/ActivationNotice"
          />
        )}
        {isExpired && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapFlow.review.expiredTitle')}
            description={t('swapFlow.review.expiredBody')}
            testID="SwapReview/Expired"
          />
        )}
        <View style={styles.box}>
          <LineItemRow
            title={t('swapFlow.review.youSwap')}
            amount={amountLabel}
            testID="SwapReview/YouSwap"
          />
          <View>
            <LineItemRow
              title={t(
                offerOnly ? 'swapFlow.review.youReceiveAtLeast' : 'swapFlow.review.youReceive'
              )}
              amount={receiveValue}
              textStyle={isExpired ? styles.stale : undefined}
              isLoading={offerOnly ? !receiveValue : rowsLoading}
              testID="SwapReview/YouReceive"
            />
            <View style={styles.subContainer}>
              {receiveSub}
              {!!previousReceiveLabel && !isExpired && (
                <Text style={styles.before} testID="SwapReview/Before">
                  {t('swapFlow.review.before', { amount: previousReceiveLabel })}
                </Text>
              )}
            </View>
          </View>
          {!!dollarPrice && !!usdToLocalRate && (
            <LineItemRow
              title={t('swapFlow.review.dollarPrice')}
              amount={t('swapFlow.review.dollarPriceValue', {
                amount: localAmountLabel(localCurrencySymbol, dollarPrice),
              })}
              textStyle={isExpired ? styles.stale : undefined}
              isLoading={rowsLoading}
              testID="SwapReview/DollarPrice"
            />
          )}
          {offerOnly && shownOffer ? (
            <LineItemRow
              title={t('swapFlow.review.priceCost')}
              amount={offerCostLabel(t, shownOffer, flow.fromToken, flow.quoteToToken)}
              testID="SwapReview/PriceCost"
            />
          ) : (
            showsPriceCost(rowCost) && (
              <LineItemRow
                title={t('swapFlow.review.priceCost')}
                amount={priceCostLabel(t, rowCost, priceCostToken)}
                textStyle={isExpired ? styles.stale : undefined}
                isLoading={rowsLoading}
                testID="SwapReview/PriceCost"
              />
            )
          )}
          <View>
            <LineItemRow
              title={t('swapFlow.review.networkFee')}
              titleIcon={
                <Touchable
                  onPress={() => {
                    AppAnalytics.track(SwapEvents.swap_show_info, {
                      type: SwapShowInfoType.FEES,
                    })
                    detailRef.current?.snapToIndex(0)
                  }}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  accessibilityLabel={t('swapFlow.review.feeInfoA11y')}
                  testID="SwapReview/FeeInfo"
                >
                  <InfoIcon size={16} color={Colors.gray4} />
                </Touchable>
              }
              amount={feeLabel}
              isLoading={rowsLoading || offerOnly}
              testID="SwapReview/NetworkFee"
            />
            {!totalLabel && !!feeTokenName && (
              <View style={styles.subContainer}>
                <Text style={styles.sub}>
                  {t('swapFlow.review.fromYour', { token: feeTokenName })}
                </Text>
              </View>
            )}
          </View>
          {!!totalLabel && (
            <>
              <View style={styles.divider} />
              <LineItemRow
                title={t('swapFlow.review.total')}
                amount={totalLabel}
                isLoading={rowsLoading}
                testID="SwapReview/Total"
              />
              <View style={styles.subContainer}>
                <Text style={styles.sub}>{t('swapFlow.review.fromYour', { token: fromName })}</Text>
              </View>
            </>
          )}
        </View>
        <View style={styles.spacer} />
        {!isExpired && showPriceImpact && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapScreen.priceImpactWarning.title')}
            description={t('swapFlow.review.priceImpactBody')}
            testID="SwapReview/PriceImpact"
          />
        )}
        {!isExpired && !showPriceImpact && showMissingPriceImpact && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapScreen.missingSwapImpactWarning.title')}
            description={t('swapScreen.missingSwapImpactWarning.body')}
            testID="SwapReview/MissingPriceImpact"
          />
        )}
      </ScrollView>
      <StickyCtaBottom>
        {!!flow.lossToAccept && !isExpired && (
          <LossCheck
            offer={offerAtQuoteCost(flow.lossToAccept, priceCost)}
            accepted={flow.lossAccepted}
            sellToken={flow.fromToken}
            buyToken={flow.quoteToToken}
            pesos={flow.issue?.kind === 'acceptLoss' ? flow.issue.pesos : undefined}
            tryUpTo={
              flow.issue?.kind === 'acceptLoss' && flow.issue.maxAmount
                ? {
                    label: t('swapFlow.amount.tryUpTo', {
                      amount: exchangeAmountLabel(flow.fromToken, flow.issue.maxAmount),
                    }),
                    onPress: () => {
                      const maxAmount =
                        flow.issue?.kind === 'acceptLoss' ? flow.issue.maxAmount : null
                      if (maxAmount) navigation.setParams({ amount: maxAmount.toString() })
                    },
                  }
                : undefined
            }
            onAccept={flow.acceptLoss}
            onUnaccept={flow.unacceptLoss}
            testID="SwapReview/LossCheck"
          />
        )}
        <Button
          text={
            isExpired
              ? t('swapFlow.review.refresh')
              : t('swapFlow.review.cta', { amount: amountLabel })
          }
          onPress={onPressCta}
          size={BtnSizes.FULL}
          disabled={isExpired ? false : !flow.canContinue || busy}
          showLoading={busy}
          testID="SwapReview/Confirm"
        />
        <Button
          text={t('cancel')}
          onPress={onCancel}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          disabled={busy}
          testID="SwapReview/Cancel"
        />
      </StickyCtaBottom>
      <ExchangeDetailSheet
        forwardedRef={detailRef}
        title={t('swapFlow.detail.titleSwap')}
        networkFee={flow.networkFee}
        appFee={flow.appFee}
        minReceive={minReceive}
        receiveToken={flow.quoteToToken}
        slippagePercentage={flow.slippagePercentage}
        isLoading={flow.loading}
      />
      <TransactionFlowShell
        onRetry={() => {
          if (!multiSwapInFlight || !flow.quoteToToken) return
          // Only the legs that did not land: re-planning the whole amount
          // would swap the landed legs' dollars a second time.
          const remainingSteps = stepsLeftToRetry(multiSwapInFlight)
          if (remainingSteps.length === 0) return
          setMultiSwapPending(true)
          dispatch(
            executeMultiSwap({
              steps: remainingSteps,
              toTokenId: flow.quoteToToken.tokenId,
              origin,
              pinReason,
            })
          )
        }}
        onCancel={() => dispatch(multiSwapCleared())}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  contentContainer: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    flexGrow: 1,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginTop: Spacing.Tiny4,
  },
  box: {
    backgroundColor: Colors.gray1,
    borderColor: Colors.gray2,
    borderWidth: 1,
    borderRadius: 12,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  subContainer: {
    alignItems: 'flex-end',
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  sub: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  before: {
    ...typeScale.labelSmall,
    color: Colors.black,
  },
  stale: {
    color: Colors.gray4,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.gray2,
  },
  spacer: {
    flex: 1,
  },
  stateContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
})
