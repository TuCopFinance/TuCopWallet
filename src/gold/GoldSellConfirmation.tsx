import { NativeStackScreenProps } from '@react-navigation/native-stack'
import { convertTokenToLocalAmount } from 'src/tokens/utils'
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
import LineItemRow from 'src/components/LineItemRow'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { LossCheck, LossNotice, lossAmountLabel } from 'src/swap/LossAcceptance'
import Touchable from 'src/components/Touchable'
import CustomHeader from 'src/components/header/CustomHeader'
import { SPEND_BALANCE_SHORT } from 'src/gold/consts'
import { goldErrorSelector, goldSellStatusSelector } from 'src/gold/selectors'
import { resetGoldFlow, sellGoldStart } from 'src/gold/slice'
import { useGoldSellToken } from 'src/gold/goldSellPrice'
import { ouncesLabel } from 'src/gold/ounces'
import { useGoldSellFlow } from 'src/gold/useGoldSellFlow'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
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
import { exchangeTokenName } from 'src/swap/useSwapFlow'

type Props = NativeStackScreenProps<StackParamList, Screens.GoldSellConfirmation>

type Phase = 'review' | 'confirming' | 'expired'

const OUNCES_DISPLAY_DECIMALS = 6

// Vender oro 3 de 3 (s5-11 family). Same re-quote and expired rules as the
// Cambiar review.
export default function GoldSellConfirmation({ route }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { toTokenId, xautAmount, priceUsd } = route.params
  const sellToken = useGoldSellToken(priceUsd)
  const { balance } = useXaut0Balance()
  const flow = useGoldSellFlow({ toTokenId, xautAmount, immediate: true })
  const priceCost = flow.quote?.quote.priceCost
  const sellStatus = useSelector(goldSellStatusSelector)
  const goldError = useSelector(goldErrorSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const detailRef = useRef<BottomSheetModalRefType>(null)

  const [phase, setPhase] = useState<Phase>('review')
  const [requoteFailed, setRequoteFailed] = useState(false)
  const [submittedHere, setSubmittedHere] = useState(false)
  const [shownReceive, setShownReceive] = useState<string | null>(null)
  const [previousReceive, setPreviousReceive] = useState<string | null>(null)

  const receiveLabel = flow.receiveAmount
    ? exchangeAmountLabel(flow.toToken, flow.receiveAmount)
    : null

  useEffect(() => {
    if (phase === 'review' && receiveLabel && !flow.loading) setShownReceive(receiveLabel)
  }, [receiveLabel, flow.loading, phase])

  const pressedStamp = useRef<unknown>(null)
  useEffect(() => {
    if (phase !== 'confirming' || flow.loading || flow.quoteStamp === pressedStamp.current) return
    if (!flow.canContinue || !receiveLabel) {
      setRequoteFailed(true)
      setPhase('review')
      return
    }
    if (shownReceive && receiveLabel !== shownReceive) {
      setPreviousReceive(shownReceive)
      setPhase('expired')
      return
    }
    submit()
    setPhase('review')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, flow.loading, flow.quoteStamp])

  const sellLocal = useMemo(
    () =>
      convertTokenToLocalAmount({
        tokenAmount: flow.parsedOunces,
        tokenInfo: sellToken,
        usdToLocalRate,
      }),
    [usdToLocalRate, sellToken, flow.parsedOunces]
  )
  const sellLabel = sellLocal
    ? localAmountLabel(localCurrencySymbol, sellLocal)
    : t('goldFlow.home.ounces', { amount: ouncesLabel(flow.parsedOunces) })

  const receiveLocal = useMemo(
    () =>
      convertTokenToLocalAmount({
        tokenAmount: flow.receiveAmount ?? null,
        tokenInfo: flow.toToken,
        usdToLocalRate,
      }),
    [usdToLocalRate, flow.receiveAmount, flow.toToken]
  )
  const pricePerOunceLocal =
    receiveLocal && flow.parsedOunces.gt(0) ? receiveLocal.dividedBy(flow.parsedOunces) : null

  function submit() {
    if (!flow.quote) return
    AppAnalytics.track(GoldEvents.gold_sell_confirm, { amount: flow.parsedOunces.toString() })
    setSubmittedHere(true)
    dispatch(
      sellGoldStart({
        toTokenId,
        xautAmount: flow.parsedOunces.toString(),
        quote: flow.quote.quote,
        origin: 'gold',
        pinReason: t('goldFlow.pin.sellPurpose', { amount: sellLabel }),
      })
    )
  }

  const onPressCta = () => {
    if (phase === 'confirming') return
    if (phase === 'expired') {
      setShownReceive(null)
      setPhase('review')
      flow.refresh()
      return
    }
    setRequoteFailed(false)
    pressedStamp.current = flow.quoteStamp
    setPhase('confirming')
    flow.refresh()
  }

  const onCancel = () => {
    dispatch(resetGoldFlow())
    finishExchange('gold')
  }

  const status = submittedHere ? sellStatus : 'idle'

  if (status === 'loading') {
    return (
      <Screen>
        <View style={styles.stateContainer}>
          <StateCard
            variant="loading"
            title={t('goldFlow.progress.sellTitle')}
            subtitle={t('swapFlow.progress.keepOpen')}
            testID="GoldSellConfirmation/Progress"
          />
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
            title={t('goldFlow.inCourse.sellTitle')}
            subtitle={t('swapFlow.inCourse.body')}
            testID="GoldSellConfirmation/InCourse"
          />
        </View>
        <StickyCtaBottom>
          <Button
            text={t('done')}
            onPress={() => finishExchange('gold')}
            size={BtnSizes.FULL}
            testID="GoldSellConfirmation/InCourse/Done"
          />
          <Button
            text={t('swapFlow.result.viewActivity')}
            onPress={() => finishExchange('activity')}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="GoldSellConfirmation/InCourse/Activity"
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
            title={t('goldFlow.failed.sellTitle')}
            subtitle={t('goldFlow.failed.sellBody')}
            testID="GoldSellConfirmation/Failed"
          >
            {!!goldError && (
              <Text style={styles.sub} testID="GoldSellConfirmation/Failed/Detail">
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
              setShownReceive(null)
              flow.refresh()
            }}
            size={BtnSizes.FULL}
            testID="GoldSellConfirmation/Failed/Retry"
          />
          <Button
            text={t('cancel')}
            onPress={onCancel}
            type={BtnTypes.TERTIARY}
            size={BtnSizes.FULL}
            testID="GoldSellConfirmation/Failed/Cancel"
          />
        </StickyCtaBottom>
      </Screen>
    )
  }

  const isExpired = phase === 'expired'
  const busy = phase === 'confirming'
  const rowsLoading = flow.loading && phase !== 'confirming'
  const shownOffer =
    flow.lossToAccept && !isExpired ? offerAtQuoteCost(flow.lossToAccept, priceCost) : null
  const offerOnly = !!shownOffer && !flow.receiveAmount
  const offerReceive = shownOffer?.receive
    ? exchangeAmountLabel(flow.toToken, shownOffer.receive)
    : undefined
  const overBalance = balance.gt(0) && flow.parsedOunces.gt(balance)

  const minReceive = flow.receiveAmount
    ? flow.receiveAmount.multipliedBy(
        new BigNumber(1).minus(new BigNumber(flow.slippagePercentage).dividedBy(100))
      )
    : null
  const feeLabel = flow.networkFeeLocal
    ? t('swapFlow.review.approx', {
        amount: localAmountLabel(localCurrencySymbol, flow.networkFeeLocal),
      })
    : undefined
  const feeTokenName = flow.networkFee ? exchangeTokenName(flow.networkFee.token) : ''

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('goldFlow.sell.title')}
      />
      <ScrollView contentContainerStyle={styles.contentContainer}>
        <StepProgress step={3} totalSteps={3} testID="GoldSellConfirmation/StepProgress" />
        <View>
          <Text style={styles.title}>{t('goldFlow.review.sellTitle')}</Text>
          {!isExpired && <Text style={styles.subtitle}>{t('swapFlow.review.irreversible')}</Text>}
        </View>
        {isExpired && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            title={t('swapFlow.review.expiredTitle')}
            description={t('swapFlow.review.expiredBody')}
            testID="GoldSellConfirmation/Expired"
          />
        )}
        <View style={styles.box}>
          <View>
            <LineItemRow
              title={t('swapFlow.review.youPay')}
              amount={t('goldFlow.review.ouncesOfGold', {
                amount: flow.parsedOunces.toFormat(OUNCES_DISPLAY_DECIMALS, BigNumber.ROUND_DOWN),
              })}
              testID="GoldSellConfirmation/YouSell"
            />
            {sellLocal && (
              <View style={styles.subContainer}>
                <Text style={styles.sub} testID="GoldSellConfirmation/YouSellLocal">
                  {t('swapFlow.review.approx', { amount: sellLabel })}
                </Text>
              </View>
            )}
          </View>
          <View>
            <LineItemRow
              title={t(
                offerOnly ? 'swapFlow.review.youReceiveAtLeast' : 'swapFlow.review.youReceive'
              )}
              amount={offerOnly ? offerReceive : (receiveLabel ?? undefined)}
              textStyle={isExpired ? styles.stale : undefined}
              isLoading={offerOnly ? !offerReceive : rowsLoading}
              testID="GoldSellConfirmation/YouReceive"
            />
            <View style={styles.subContainer}>
              {!!previousReceive && !isExpired && (
                <Text style={styles.before} testID="GoldSellConfirmation/Before">
                  {t('swapFlow.review.before', { amount: previousReceive })}
                </Text>
              )}
            </View>
          </View>
          {offerOnly && shownOffer ? (
            <LineItemRow
              title={t('swapFlow.review.loss')}
              amount={lossRowLabel(t, shownOffer)}
              testID="GoldSellConfirmation/PriceCost"
            />
          ) : (
            showsPriceCost(priceCost) && (
              <LineItemRow
                title={t('swapFlow.review.loss')}
                amount={lossRowLabel(t, priceCost)}
                textStyle={isExpired ? styles.stale : undefined}
                isLoading={rowsLoading}
                testID="GoldSellConfirmation/PriceCost"
              />
            )
          )}
          <ReviewDetails
            unmeasured={!offerOnly && !rowsLoading && !showsPriceCost(priceCost)}
            testID="GoldSellConfirmation/Details"
          >
            {offerOnly && shownOffer ? (
              <DetailLine
                label={t('swapFlow.review.lossAmount')}
                value={lossAmountLabel(shownOffer, flow.xaut0Token, flow.toToken)}
                testID="GoldSellConfirmation/LossAmount"
              />
            ) : (
              showsPriceCost(priceCost) && (
                <DetailLine
                  label={t('swapFlow.review.lossAmount')}
                  value={lossMoneyLabel(t, priceCost, flow.toToken)}
                  testID="GoldSellConfirmation/LossAmount"
                />
              )
            )}
            {!!minReceive && (
              <DetailLine
                label={t('swapFlow.detail.minReceive')}
                value={exchangeAmountLabel(flow.toToken, minReceive)}
                testID="GoldSellConfirmation/MinReceive"
              />
            )}
            {!!pricePerOunceLocal && (
              <DetailLine
                label={t('goldFlow.review.goldPrice')}
                value={`${localAmountLabel(localCurrencySymbol, pricePerOunceLocal)} ${t('goldFlow.review.perOunce')}`}
                testID="GoldSellConfirmation/GoldPrice"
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
                    testID="GoldSellConfirmation/FeeInfo"
                  >
                    <InfoIcon size={16} color={Colors.gray4} />
                  </Touchable>
                }
                value={feeLabel}
                testID="GoldSellConfirmation/NetworkFee"
              />
            )}
            {!!feeTokenName && (
              <Text style={styles.sub}>
                {t('swapFlow.review.fromYour', { token: feeTokenName })}
              </Text>
            )}
          </ReviewDetails>
        </View>
        {requoteFailed && !flow.issue && !flow.loading && (
          <InLineNotification
            variant={NotificationVariant.Error}
            description={t('swapFlow.review.requoteFailed')}
            testID="GoldSellConfirmation/RequoteFailed"
          />
        )}
        {!!flow.lossToAccept && !isExpired && (
          <LossNotice
            offer={offerAtQuoteCost(flow.lossToAccept, priceCost)}
            changed={flow.issue?.kind === 'acceptLoss' && flow.issue.changed}
            sellToken={flow.xaut0Token}
            buyToken={flow.toToken}
            testID="GoldSellConfirmation/Loss"
          />
        )}
        {flow.issue && !flow.loading && flow.issue.kind !== 'acceptLoss' && (
          <InLineNotification
            variant={NotificationVariant.Error}
            description={
              flow.issue.kind === 'offline'
                ? t('swapFlow.amount.offline')
                : flow.issue.kind === 'rateLimited'
                  ? t('swapFlow.amount.rateLimited', { seconds: flow.issue.seconds })
                  : flow.issue.kind === 'feeMissing'
                    ? t('swapScreen.notEnoughBalanceForGas.description', {
                        feeCurrencies: `${t('assets.pesos')} / ${t('assets.dollars')}`,
                      })
                    : t('goldFlow.sell.noPrice')
            }
            testID="GoldSellConfirmation/Issue"
          />
        )}
        <View style={styles.spacer} />
      </ScrollView>
      <StickyCtaBottom>
        {!!flow.lossToAccept && !isExpired && (
          <LossCheck
            offer={offerAtQuoteCost(flow.lossToAccept, priceCost)}
            accepted={flow.lossAccepted}
            sellToken={flow.xaut0Token}
            buyToken={flow.toToken}
            pesos={flow.issue?.kind === 'acceptLoss' ? flow.issue.pesos : undefined}
            onAccept={flow.acceptLoss}
            onUnaccept={flow.unacceptLoss}
            testID="GoldSellConfirmation/LossCheck"
          />
        )}
        <Button
          text={
            isExpired
              ? t('swapFlow.review.refresh')
              : t('goldFlow.review.sellCta', { amount: sellLabel })
          }
          onPress={onPressCta}
          size={BtnSizes.FULL}
          disabled={isExpired ? false : !flow.canContinue || busy || overBalance}
          showLoading={busy}
          testID="GoldSellConfirmation/Confirm"
        />
        <Button
          text={t('cancel')}
          onPress={onCancel}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          disabled={busy}
          testID="GoldSellConfirmation/Cancel"
        />
      </StickyCtaBottom>
      <ExchangeDetailSheet
        forwardedRef={detailRef}
        title={t('swapFlow.detail.titleSell')}
        networkFee={flow.networkFee}
        minReceive={minReceive}
        receiveToken={flow.toToken}
        slippagePercentage={flow.slippagePercentage}
        isLoading={flow.loading}
      />
    </Screen>
  )
}

GoldSellConfirmation.navigationOptions = {
  headerShown: false,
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
