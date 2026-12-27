import { useIsFocused } from '@react-navigation/native'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { GoldEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import AmountLineView from 'src/swap/AmountLine'
import { LossCheck, LossNotice, lossAmountLabel } from 'src/swap/LossAcceptance'
import LineItemRow from 'src/components/LineItemRow'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import { executeMultiSwap, multiSwapCleared } from 'src/dollarsSpend'
import { inFlightSelector, stepsLeftToRetry } from 'src/dollarsSpend/selectors'
import TransactionFlowShell from 'src/dollarsSpend/TransactionFlowShell'
import { SPEND_BALANCE_SHORT } from 'src/gold/consts'
import { goldBuyStatusSelector, goldErrorSelector } from 'src/gold/selectors'
import { currentInFlightForKindSelector } from 'src/lib/useTransactionInFlight/selectors'
import { buyGoldStart, resetGoldFlow } from 'src/gold/slice'
import { useGoldBuyFlow } from 'src/gold/useGoldBuyFlow'
import InfoIcon from 'src/icons/status/InfoIcon'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import ExchangeDetailSheet from 'src/swap/ExchangeDetailSheet'
import { exchangeAmountLabel, localAmountLabel } from 'src/swap/exchangeFormat'
import { DetailLine, lossMoneyLabel, lossRowLabel, ReviewDetails } from 'src/swap/ReviewDetails'
import { offerAtQuoteCost, showsPriceCost } from 'src/swap/quoteGuards'
import { finishExchange } from 'src/swap/finishExchange'
import { AppFeeAmount } from 'src/swap/types'
import {
  exchangeTokenName,
  isDollarsToken,
  noGoodPriceText,
  noPriceText,
} from 'src/swap/useSwapFlow'
import networkConfig from 'src/web3/networkConfig'

type Props = NativeStackScreenProps<StackParamList, Screens.GoldBuyConfirmation>

type Phase = 'review' | 'confirming' | 'expired'

const OUNCES_DISPLAY_DECIMALS = 6

// Comprar oro 3 de 3 (s5-09 family). Re-quotes on mount and on the CTA; a
// moved value shows "Este valor venció" instead of buying at the old price.
export default function GoldBuyConfirmation({ route, navigation }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { fromTokenId, fromAmount } = route.params
  const flow = useGoldBuyFlow({ fromTokenId, amount: fromAmount })
  const buyStatus = useSelector(goldBuyStatusSelector)
  const goldError = useSelector(goldErrorSelector)
  const goldInFlight = useSelector((state) => currentInFlightForKindSelector(state, 'gold'))
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const multiSwapInFlight = useSelector(inFlightSelector)
  const detailRef = useRef<BottomSheetModalRefType>(null)

  const [phase, setPhase] = useState<Phase>('review')
  const [requoteFailed, setRequoteFailed] = useState(false)
  const [submittedHere, setSubmittedHere] = useState(false)
  const [multiSwapPending, setMultiSwapPending] = useState(false)
  const [shownOunces, setShownOunces] = useState<string | null>(null)
  const [previousOunces, setPreviousOunces] = useState<string | null>(null)

  const ouncesLabel = flow.receiveOunces
    ? flow.receiveOunces.toFormat(OUNCES_DISPLAY_DECIMALS, BigNumber.ROUND_DOWN)
    : null

  useEffect(() => {
    if (phase === 'review' && ouncesLabel && !flow.loading) setShownOunces(ouncesLabel)
  }, [ouncesLabel, flow.loading, phase])

  const pressedStamp = useRef<unknown>(null)
  useEffect(() => {
    if (phase !== 'confirming' || flow.loading || flow.quoteStamp === pressedStamp.current) return
    if (!flow.canContinue || !ouncesLabel) {
      setRequoteFailed(true)
      setPhase('review')
      return
    }
    if (shownOunces && ouncesLabel !== shownOunces) {
      setPreviousOunces(shownOunces)
      setPhase('expired')
      return
    }
    submit()
    setPhase('review')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, flow.loading, flow.quoteStamp])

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

  const amountLabel = exchangeAmountLabel(flow.fromToken, flow.parsedAmount)

  const spendLocal = useMemo(
    () =>
      convertTokenToLocalAmount({
        tokenAmount: flow.parsedAmount,
        tokenInfo: flow.fromToken,
        usdToLocalRate,
      }),
    [usdToLocalRate, flow.fromToken, flow.parsedAmount]
  )

  // Price per ounce from this quote, so it matches "Recibes".
  const pricePerOunceLocal =
    spendLocal && flow.receiveOunces?.gt(0) ? spendLocal.dividedBy(flow.receiveOunces) : null

  const pinReason = t('goldFlow.pin.buyPurpose', { amount: amountLabel })

  function submit() {
    AppAnalytics.track(GoldEvents.gold_buy_confirm, { amount: flow.parsedAmount.toString() })
    if (flow.isVirtualDolares) {
      if (!flow.multiSwapPlan || flow.multiSwapPlan.shortfall.gt(0)) return
      setMultiSwapPending(true)
      dispatch(
        executeMultiSwap({
          steps: flow.multiSwapPlan.steps,
          toTokenId: networkConfig.xaut0TokenId,
          origin: 'gold',
          pinReason,
        })
      )
      return
    }
    if (!flow.quote) return
    setSubmittedHere(true)
    dispatch(
      buyGoldStart({
        fromTokenId,
        fromAmount: flow.parsedAmount.toString(),
        quote: flow.quote.quote,
        origin: 'gold',
        pinReason,
      })
    )
  }

  const onPressCta = () => {
    if (phase === 'confirming') return
    if (phase === 'expired') {
      setShownOunces(null)
      setPhase('review')
      flow.refresh()
      return
    }
    setRequoteFailed(false)
    pressedStamp.current = flow.quoteStamp
    setPhase('confirming')
    flow.refresh()
  }

  const onRetryQuote = () => {
    setRequoteFailed(false)
    flow.refresh()
  }

  // The price problem sits under the title, above the summary, with
  // Reintentar beside it: below the summary it fell under the buttons on a
  // 320 pt phone.
  const reviewNotice: { text: string; retry: boolean; testID: string } | null =
    flow.issue &&
    !flow.loading &&
    ['offline', 'rateLimited', 'noGoodPrice', 'noPrice'].includes(flow.issue.kind)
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
          testID: 'GoldBuyConfirmation/Issue',
        }
      : requoteFailed && !flow.issue && !flow.loading
        ? {
            text: t('swapFlow.review.requoteFailed'),
            retry: true,
            testID: 'GoldBuyConfirmation/RequoteFailed',
          }
        : null

  const onCancel = () => {
    dispatch(resetGoldFlow())
    finishExchange('gold')
  }

  const status = submittedHere ? buyStatus : 'idle'

  if (status === 'loading') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="loading"
            title={t('goldFlow.progress.buyTitle')}
            subtitle={t('swapFlow.progress.keepOpen')}
            testID="GoldBuyConfirmation/Progress"
          >
            <BuyProgressRows
              steps={goldInFlight?.steps ?? 1}
              sent={goldInFlight?.currentStep ?? 0}
            />
          </StateCard>
        </View>
      </Screen>
    )
  }
  if (status === 'pending') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="info"
            title={t('goldFlow.inCourse.title')}
            subtitle={t('swapFlow.inCourse.body')}
            testID="GoldBuyConfirmation/InCourse"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={() => finishExchange('gold')}
            size={BtnSizes.FULL}
            testID="GoldBuyConfirmation/InCourse/Done"
          />
          <Button
            text={t('swapFlow.result.viewActivity')}
            onPress={() => finishExchange('activity')}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="GoldBuyConfirmation/InCourse/Activity"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }
  if (status === 'error') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="error"
            title={t('goldFlow.failed.buyTitle')}
            subtitle={t('swapFlow.failed.body')}
            testID="GoldBuyConfirmation/Failed"
          >
            {!!goldError && (
              <Text style={styles.sub} testID="GoldBuyConfirmation/Failed/Detail">
                {goldError === SPEND_BALANCE_SHORT
                  ? t('goldFlow.feeShortfall.notEnoughBody')
                  : goldError}
              </Text>
            )}
          </StateCard>
        </View>
        <StickyCtaBottom>
          <Button
            text={t('swapFlow.retry')}
            onPress={() => {
              dispatch(resetGoldFlow())
              setSubmittedHere(false)
              setShownOunces(null)
              flow.refresh()
            }}
            size={BtnSizes.FULL}
            testID="GoldBuyConfirmation/Failed/Retry"
          />
          <Button
            text={t('cancel')}
            onPress={onCancel}
            type={BtnTypes.TERTIARY}
            size={BtnSizes.FULL}
            testID="GoldBuyConfirmation/Failed/Cancel"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  const isExpired = phase === 'expired'
  const busy = phase === 'confirming' || !!multiSwapInFlight || multiSwapPending
  const rowsLoading = flow.loading && phase !== 'confirming'

  const feeIsFromToken =
    !!flow.networkFee &&
    (flow.networkFee.token?.tokenId === flow.fromToken?.tokenId ||
      (flow.isVirtualDolares && isDollarsToken(flow.networkFee.token?.tokenId)))
  const feeLabel = flow.networkFeeLocal
    ? t('swapFlow.review.approx', {
        amount: localAmountLabel(localCurrencySymbol, flow.networkFeeLocal),
      })
    : undefined
  const feeTokenName = flow.networkFee ? exchangeTokenName(flow.networkFee.token) : ''
  const priceCost = flow.quote?.quote.priceCost
  const rowCost = flow.isVirtualDolares ? flow.multiSwapQuote.priceCost : priceCost
  const shownOffer =
    flow.lossToAccept && !isExpired ? offerAtQuoteCost(flow.lossToAccept, priceCost) : null
  const offerOnly = !!shownOffer && !flow.receiveOunces
  const offerOunces = shownOffer?.receive
    ? new BigNumber(shownOffer.receive).toFormat(OUNCES_DISPLAY_DECIMALS, BigNumber.ROUND_DOWN)
    : null
  const totalLabel =
    feeIsFromToken && flow.networkFee
      ? exchangeAmountLabel(flow.fromToken, flow.parsedAmount.plus(flow.networkFee.amount))
      : null

  const minReceive = flow.receiveOunces
    ? flow.receiveOunces.multipliedBy(
        new BigNumber(1).minus(new BigNumber(flow.slippagePercentage).dividedBy(100))
      )
    : null

  const appFee: AppFeeAmount | undefined = (() => {
    const percentage = new BigNumber(flow.quote?.quote.appFeePercentageIncludedInPrice ?? 0)
    if (!flow.fromToken || flow.isVirtualDolares || !percentage.gt(0)) return undefined
    return {
      token: flow.fromToken,
      amount: flow.parsedAmount.times(percentage).dividedBy(100),
      percentage,
    }
  })()

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('goldFlow.buy.title')}
      />
      <ScrollView contentContainerStyle={styles.contentContainer}>
        <StepProgress step={3} totalSteps={3} testID="GoldBuyConfirmation/StepProgress" />
        <View>
          <Text style={styles.title}>{t('goldFlow.review.buyTitle')}</Text>
          {!isExpired && <Text style={styles.subtitle}>{t('swapFlow.review.irreversible')}</Text>}
        </View>
        {!!flow.lossToAccept && !isExpired && (
          <LossNotice
            offer={offerAtQuoteCost(flow.lossToAccept, priceCost)}
            changed={flow.issue?.kind === 'acceptLoss' && flow.issue.changed}
            sellToken={flow.fromToken}
            buyToken={flow.xaut0Token}
            testID="GoldBuyConfirmation/Loss"
          />
        )}
        {reviewNotice && (
          <AmountLineView
            line={{
              kind: 'error',
              text: reviewNotice.text,
              action: reviewNotice.retry
                ? {
                    label: t('swapFlow.retry'),
                    onPress: onRetryQuote,
                    testID: 'GoldBuyConfirmation/Retry',
                  }
                : undefined,
            }}
            testID={reviewNotice.testID}
          />
        )}
        {isExpired && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapFlow.review.expiredTitle')}
            description={t('swapFlow.review.expiredBody')}
            testID="GoldBuyConfirmation/Expired"
          />
        )}
        <View style={styles.box}>
          <LineItemRow
            title={t('goldFlow.buy.youPay')}
            amount={totalLabel ?? amountLabel}
            isLoading={!!totalLabel && rowsLoading}
            testID="GoldBuyConfirmation/YouPay"
          />
          <View>
            <LineItemRow
              title={t(
                offerOnly ? 'swapFlow.review.youReceiveAtLeast' : 'swapFlow.review.youReceive'
              )}
              amount={
                offerOnly
                  ? offerOunces
                    ? t('goldFlow.review.ounces', { amount: offerOunces })
                    : undefined
                  : ouncesLabel
                    ? t('goldFlow.review.ounces', { amount: ouncesLabel })
                    : undefined
              }
              textStyle={isExpired ? styles.stale : undefined}
              isLoading={offerOnly ? !offerOunces : rowsLoading}
              testID="GoldBuyConfirmation/YouReceive"
            />
            <View style={styles.subContainer}>
              <Text style={styles.sub}>{t('goldFlow.review.ofGold')}</Text>
              {!!previousOunces && !isExpired && (
                <Text style={styles.before} testID="GoldBuyConfirmation/Before">
                  {t('swapFlow.review.before', {
                    amount: t('goldFlow.review.ounces', { amount: previousOunces }),
                  })}
                </Text>
              )}
            </View>
          </View>
          {offerOnly && shownOffer ? (
            <LineItemRow
              title={t('swapFlow.review.loss')}
              amount={lossRowLabel(t, shownOffer)}
              testID="GoldBuyConfirmation/PriceCost"
            />
          ) : (
            showsPriceCost(rowCost) && (
              <LineItemRow
                title={t('swapFlow.review.loss')}
                amount={lossRowLabel(t, rowCost)}
                textStyle={isExpired ? styles.stale : undefined}
                isLoading={rowsLoading}
                testID="GoldBuyConfirmation/PriceCost"
              />
            )
          )}
          <ReviewDetails
            unmeasured={!offerOnly && !rowsLoading && !showsPriceCost(rowCost)}
            testID="GoldBuyConfirmation/Details"
          >
            {offerOnly && shownOffer ? (
              <DetailLine
                label={t('swapFlow.review.lossAmount')}
                value={lossAmountLabel(shownOffer, flow.fromToken, flow.xaut0Token)}
                testID="GoldBuyConfirmation/LossAmount"
              />
            ) : (
              showsPriceCost(rowCost) && (
                <DetailLine
                  label={t('swapFlow.review.lossAmount')}
                  value={lossMoneyLabel(t, rowCost, flow.fromToken)}
                  testID="GoldBuyConfirmation/LossAmount"
                />
              )
            )}
            {!!pricePerOunceLocal && (
              <DetailLine
                label={t('goldFlow.review.goldPrice')}
                value={`${localAmountLabel(localCurrencySymbol, pricePerOunceLocal)} ${t('goldFlow.review.perOunce')}`}
                testID="GoldBuyConfirmation/GoldPrice"
              />
            )}
            {!!totalLabel && (
              <DetailLine
                label={t('swapFlow.review.youSwap')}
                value={amountLabel}
                testID="GoldBuyConfirmation/Total"
              />
            )}
            {!!feeLabel && (
              <DetailLine
                label={t('swapFlow.review.networkFee')}
                titleIcon={
                  <Touchable
                    onPress={() => detailRef.current?.snapToIndex(0)}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    accessibilityLabel={t('swapFlow.review.feeInfoA11y')}
                    testID="GoldBuyConfirmation/FeeInfo"
                  >
                    <InfoIcon size={16} color={Colors.gray4} />
                  </Touchable>
                }
                value={feeLabel}
                testID="GoldBuyConfirmation/NetworkFee"
              />
            )}
            {!!feeTokenName && (
              <Text style={styles.sub}>
                {t('swapFlow.review.fromYour', { token: feeTokenName })}
              </Text>
            )}
          </ReviewDetails>
        </View>
        <View style={styles.spacer} />
      </ScrollView>
      <StickyCtaBottom>
        {!!flow.lossToAccept && !isExpired && (
          <LossCheck
            offer={offerAtQuoteCost(flow.lossToAccept, priceCost)}
            accepted={flow.lossAccepted}
            sellToken={flow.fromToken}
            buyToken={flow.xaut0Token}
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
                      if (maxAmount) navigation.setParams({ fromAmount: maxAmount.toString() })
                    },
                  }
                : undefined
            }
            onAccept={flow.acceptLoss}
            onUnaccept={flow.unacceptLoss}
            testID="GoldBuyConfirmation/LossCheck"
          />
        )}
        <Button
          text={
            isExpired
              ? t('swapFlow.review.refresh')
              : t('goldFlow.review.buyCta', { amount: amountLabel })
          }
          onPress={onPressCta}
          size={BtnSizes.FULL}
          disabled={isExpired ? false : !flow.canContinue || busy}
          showLoading={busy}
          testID="GoldBuyConfirmation/Confirm"
        />
        <Button
          text={t('cancel')}
          onPress={onCancel}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          disabled={busy}
          testID="GoldBuyConfirmation/Cancel"
        />
      </StickyCtaBottom>
      <ExchangeDetailSheet
        forwardedRef={detailRef}
        title={t('swapFlow.detail.titleBuy')}
        networkFee={flow.networkFee}
        appFee={appFee}
        minReceive={minReceive}
        receiveToken={flow.xaut0Token}
        slippagePercentage={flow.slippagePercentage}
        isLoading={flow.loading}
      />
      <TransactionFlowShell
        onRetry={() => {
          if (!multiSwapInFlight) return
          const remainingSteps = stepsLeftToRetry(multiSwapInFlight)
          if (remainingSteps.length === 0) return
          setMultiSwapPending(true)
          dispatch(
            executeMultiSwap({
              steps: remainingSteps,
              toTokenId: networkConfig.xaut0TokenId,
              origin: 'gold',
              pinReason,
            })
          )
        }}
        onCancel={() => dispatch(multiSwapCleared())}
      />
    </Screen>
  )
}

GoldBuyConfirmation.navigationOptions = {
  headerShown: false,
}

// s5-12: "Preparando la compra" (allowance) and "Comprando oro", each with
// its status. With one prepared tx only the buy row is shown.
export function BuyProgressRows({ steps, sent }: { steps: number; sent: number }) {
  const { t } = useTranslation()
  const status = (index: number) =>
    sent > index ? t('done') : sent === index ? t('swapFlow.progress.inProgress') : ''
  const rows =
    steps >= 2
      ? [
          { key: 'prepare', label: t('goldFlow.progress.prepare'), status: status(0) },
          { key: 'buy', label: t('goldFlow.progress.buy'), status: status(steps - 1) },
        ]
      : [{ key: 'buy', label: t('goldFlow.progress.buy'), status: status(0) }]
  return (
    <View style={styles.progressRows}>
      {rows.map((row) => (
        <View
          key={row.key}
          style={styles.progressRow}
          testID={`GoldBuyConfirmation/Step/${row.key}`}
        >
          <Text style={styles.progressLabel}>{row.label}</Text>
          <Text style={styles.progressStatus}>{row.status}</Text>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  progressRows: {
    marginTop: Spacing.Regular16,
    gap: Spacing.Smallest8,
    alignSelf: 'stretch',
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressLabel: {
    ...typeScale.bodySmall,
    color: Colors.black,
  },
  progressStatus: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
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
  spacer: {
    flex: 1,
  },
  stateContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
})
