import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import { feeLabels } from 'src/earn/feeLabels'
import {
  FLEXIBLE_CATEGORY,
  hasEarlierTerms,
  positionBreakdown,
  termLabel,
} from 'src/earn/investments'
import {
  NEERU_ALREADY_CLOSED_ERROR,
  NEERU_LOW_POOL_ERROR,
  NEERU_OUTCOME_UNKNOWN_ERROR,
} from 'src/earn/neeru/saga'
import {
  neeruCloseStatusSelector,
  neeruClosingPositionIdSelector,
  neeruFetchStatusSelector,
  neeruLastErrorSelector,
  neeruListBehindSelector,
  neeruPositionsSelector,
} from 'src/earn/neeru/selectors'
import {
  closePositionCancel,
  closePositionStart,
  emergencyCloseStart,
  fetchPositionsStart,
} from 'src/earn/neeru/slice'
import { MaturedPill, PlazoBar } from 'src/earn/neeru/PlazoParts'
import {
  catalogueFreeWindowSecs,
  neeruCatalogueCategoryByIdSelector,
} from 'src/earn/neeru/configSelectors'
import { plazoState } from 'src/earn/neeru/plazoState'
import { useNeeruCloseFee } from 'src/earn/neeru/useCloseFee'
import { useNowSeconds } from 'src/earn/neeru/useNowSeconds'
import { investmentProvider } from 'src/earn/providers'
import { goToActivity, goToMyInvestments, useResultBackGuard } from 'src/earn/resultNavigation'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import i18n from 'src/i18n'
import { navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { NetworkId } from 'src/transactions/types'
import { formatPercent } from 'src/tucopramp/format'
import { formatDayMonthYear, formatRelativeToNow } from 'src/utils/time'

type Props = NativeStackScreenProps<StackParamList, Screens.NeeruWithdrawReview>

const DAY_SECONDS = 86400

// Review and result of withdrawing one Pesos position. The result replaces
// the review in place; it only reflects a withdraw started from this screen.
export default function NeeruWithdrawReviewScreen({ route, navigation }: Props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const insets = useSafeAreaInsets()
  const positions = useSelector(neeruPositionsSelector)
  const position =
    positions.find((p) => p.positionId === route.params.position.positionId) ??
    route.params.position
  const closeStatus = useSelector(neeruCloseStatusSelector)
  const closingPositionId = useSelector(neeruClosingPositionIdSelector)
  const lastError = useSelector(neeruLastErrorSelector)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )
  const copm = useCOPm()

  const [amountOnly, setAmountOnly] = useState(!!route.params.amountOnly)
  // Set when this screen dispatched the withdraw. Redux keeps closeStatus
  // from earlier withdraws, so the result is shown only after a start here.
  const [started, setStarted] = useState(false)
  // Frozen at submit: the position refresh after closing changes the payout.
  const [submittedLabel, setSubmittedLabel] = useState<string | null>(null)

  const closeFee = useNeeruCloseFee(position.positionId, amountOnly)
  const fee = feeLabels(closeFee.result, copm)
  const noFeeBalance =
    closeFee.result?.type === 'not-enough-balance-for-gas' ||
    (feeCurrencies.length > 0 && feeCurrencies.every((token) => !token.balance.gt(0)))

  const payout = position.currentPayoutIfClosed
  const isFlexible = position.category === FLEXIBLE_CATEGORY
  const isEarly = !isFlexible && payout.isEarly
  const nowSeconds = useNowSeconds(navigation)
  const listBehind = useSelector((s) => neeruListBehindSelector(s, nowSeconds * 1000))
  useEffect(() => {
    if (listBehind && !started) dispatch(fetchPositionsStart())
  }, [listBehind, started, nowSeconds, dispatch])
  const catalogueWindowSecs = useSelector((state) =>
    catalogueFreeWindowSecs(state.neeruConfig.catalogue, position.category)
  )
  const lockSecs = useSelector(
    (state) => neeruCatalogueCategoryByIdSelector(state, position.category)?.secs
  )
  const plazo = plazoState(position, nowSeconds, catalogueWindowSecs)
  const fetchStatus = useSelector(neeruFetchStatusSelector)
  // While a renewal is pending it can land on chain before the list shows
  // it; closing the old position id then reverts and costs gas. Refresh the
  // list on entry and block the withdraw until it confirms the id is open.
  const [renewalCheck, setRenewalCheck] = useState<'idle' | 'requested' | 'loading' | 'done'>(
    plazo.phase === 'renewing' ? 'requested' : 'idle'
  )
  useEffect(() => {
    if (renewalCheck === 'requested') {
      dispatch(fetchPositionsStart())
      setRenewalCheck('loading')
    } else if (renewalCheck === 'loading' && fetchStatus !== 'loading') {
      setRenewalCheck('done')
    }
  }, [renewalCheck, fetchStatus])
  const renewalChecking = renewalCheck === 'requested' || renewalCheck === 'loading'
  const renewedAlready =
    renewalCheck === 'done' &&
    fetchStatus === 'success' &&
    !positions.some((p) => p.positionId === position.positionId)
  const renewalCheckFailed = renewalCheck === 'done' && fetchStatus === 'error'
  const elapsedSecs = nowSeconds - position.startTs
  const isFlexUnder24h = isFlexible && elapsedSecs >= 0 && elapsedSecs < DAY_SECONDS
  const flexHoursRemaining = isFlexUnder24h
    ? Math.max(1, Math.ceil((DAY_SECONDS - elapsedSecs) / 3600))
    : 0

  // A null figure means the backend could not read it: the withdraw waits for
  // a list with real figures.
  const payoutUnknown =
    !amountOnly &&
    (payout.total == null ||
      payout.interest == null ||
      position.accruedInterest == null ||
      (isEarly && payout.interestAfterPenalty == null))
  const [payoutCheck, setPayoutCheck] = useState<'idle' | 'loading'>('idle')
  const refreshPayout = () => {
    dispatch(fetchPositionsStart())
    setPayoutCheck('loading')
  }
  useEffect(() => {
    if (payoutUnknown) refreshPayout()
  }, [])
  useEffect(() => {
    if (payoutCheck === 'loading' && fetchStatus !== 'loading') setPayoutCheck('idle')
  }, [payoutCheck, fetchStatus])

  const receiveAmount = amountOnly
    ? new BigNumber(position.amount || 0)
    : payout.total != null
      ? new BigNumber(payout.total)
      : null
  const receiveLabel = receiveAmount && !payoutUnknown ? copLabel(receiveAmount) : '--'
  const earlyCharge =
    payout.interest != null && payout.interestAfterPenalty != null
      ? new BigNumber(payout.interest).minus(payout.interestAfterPenalty)
      : null
  const penaltyPercent =
    payout.penaltyBps !== null && Number.isFinite(payout.penaltyBps) && payout.penaltyBps > 0
      ? formatPercent(payout.penaltyBps / 100)
      : null
  const lostEarnings =
    position.accruedInterest != null ? new BigNumber(position.accruedInterest) : null

  const otherCloseRunning = !started && closeStatus === 'loading' && closingPositionId !== null

  const submit = () => {
    setStarted(true)
    setSubmittedLabel(receiveLabel)
    dispatch(
      amountOnly
        ? emergencyCloseStart({ positionId: position.positionId })
        : closePositionStart({ positionId: position.positionId })
    )
  }

  const resultCancel = () => {
    dispatch(closePositionCancel())
    setStarted(false)
  }

  // The low-pool answer turns this review into the deposit-only withdraw.
  const lowPool = started && closeStatus === 'error' && lastError === NEERU_LOW_POOL_ERROR
  useEffect(() => {
    if (!lowPool) return
    dispatch(closePositionCancel())
    setStarted(false)
    setAmountOnly(true)
  }, [lowPool])

  const showResult = started && closeStatus !== 'idle' && !lowPool
  const isError = closeStatus === 'error'
  const alreadyClosed = isError && lastError === NEERU_ALREADY_CLOSED_ERROR
  const pending = isError && lastError === NEERU_OUTCOME_UNKNOWN_ERROR
  const failed = isError && !alreadyClosed && !pending
  const inProgress = showResult && closeStatus === 'loading'
  // Money moved, or may have: back must not return to the filled-in review.
  const finished = showResult && (closeStatus === 'success' || pending || alreadyClosed)

  useLayoutEffect(() => {
    navigation.setOptions({ gestureEnabled: !inProgress && !finished })
  }, [navigation, inProgress, finished])

  const leave = useResultBackGuard({
    inProgress,
    finished,
    onLeave: () => {
      if (alreadyClosed || pending) dispatch(fetchPositionsStart())
      goToMyInvestments()
    },
  })

  if (showResult) {
    return (
      <Screen padding={0}>
        <ScrollView contentContainerStyle={[styles.content, styles.resultContent]}>
          {closeStatus === 'loading' && (
            <StateCard
              variant="loading"
              title={t('earnFlow.result.withdrawing', { amount: submittedLabel ?? receiveLabel })}
              subtitle={t('statusStep.dontClose')}
              testID="NeeruWithdrawReview/Loading"
            />
          )}
          {closeStatus === 'success' && (
            <StateCard
              variant="success"
              title={t('earnFlow.result.withdrewTitle', { amount: submittedLabel ?? receiveLabel })}
              subtitle={t('earnFlow.result.withdrewPesosBody')}
              testID="NeeruWithdrawReview/Success"
            />
          )}
          {failed && (
            <StateCard
              variant="error"
              title={t('earnFlow.result.withdrawFailTitle')}
              subtitle={t('earnFlow.result.withdrawFailPesosBody')}
              testID="NeeruWithdrawReview/Error"
            />
          )}
          {pending && (
            <StateCard
              variant="warning"
              title={t('earnFlow.result.withdrawPendingTitle')}
              subtitle={t('earnFlow.result.withdrawPendingBody')}
              testID="NeeruWithdrawReview/Pending"
            />
          )}
          {alreadyClosed && (
            <StateCard
              variant="info"
              title={t('neeruVaults.errors.positionAlreadyClosed')}
              subtitle={t('earnFlow.result.alreadyWithdrawnBody')}
              testID="NeeruWithdrawReview/AlreadyClosed"
            />
          )}
        </ScrollView>
        {closeStatus !== 'loading' && (
          <View style={{ paddingBottom: insets.bottom }}>
            <StickyCtaBottom>
              {failed ? (
                <>
                  <Button
                    text={t('statusStep.retry')}
                    onPress={submit}
                    size={BtnSizes.FULL}
                    testID="NeeruWithdrawReview/Retry"
                  />
                  <Button
                    text={t('cancel')}
                    onPress={resultCancel}
                    type={BtnTypes.TERTIARY}
                    size={BtnSizes.FULL}
                    style={styles.secondButton}
                    testID="NeeruWithdrawReview/ResultCancel"
                  />
                </>
              ) : (
                <>
                  <Button
                    text={t('done')}
                    onPress={leave}
                    size={BtnSizes.FULL}
                    testID="NeeruWithdrawReview/Done"
                  />
                  {(closeStatus === 'success' || pending) && (
                    <Button
                      text={t('statusStep.viewActivity')}
                      onPress={goToActivity}
                      type={BtnTypes.SECONDARY}
                      size={BtnSizes.FULL}
                      style={styles.secondButton}
                      testID="NeeruWithdrawReview/ViewActivity"
                    />
                  )}
                </>
              )}
            </StickyCtaBottom>
          </View>
        )}
      </Screen>
    )
  }

  const provider = investmentProvider(route.params.pool)
  const withdrawSub = provider
    ? t('earnFlow.review.withdrawSubProvider', {
        term: termLabel(t, position.category, route.params.pool, lockSecs),
        provider: t('earnFlow.intro.byProvider', { provider: provider.name }),
      })
    : null
  let heading: string
  let subtitle: string
  if (amountOnly) {
    heading = t('neeruVaults.emergencyCloseSheet.title')
    subtitle = t('neeruVaults.emergencyCloseSheet.subtitle')
  } else if (isEarly) {
    heading = t('earnFlow.review.titleWithdrawEarly')
    subtitle =
      withdrawSub ??
      t('earnFlow.review.earlySub', {
        date: formatDayMonthYear(Date.now(), i18n),
      })
  } else if (isFlexUnder24h) {
    heading = t('earnFlow.review.titleWithdraw')
    subtitle = t('earnFlow.review.openedWhen', {
      when: formatRelativeToNow(position.startTs * 1000, i18n),
    })
  } else {
    heading = t('earnFlow.review.titleWithdraw')
    subtitle = withdrawSub ?? t('earnFlow.review.withdrawWholeSub')
  }

  // Same parts as the position card, so Invertiste + Intereses - Penalidad
  // reads as Recibes.
  const breakdown = positionBreakdown(position)
  const shownInterest =
    payout.interest != null ? new BigNumber(payout.interest).plus(breakdown.prior ?? 0) : null
  const earlier = hasEarlierTerms(breakdown)
  // The deposit-only withdraw gives back the whole current amount, interest of
  // earlier terms included, so its first row is that amount.
  const rows: ReviewBoxRow[] = [
    amountOnly
      ? {
          label: earlier ? t('earnFlow.review.renewedHad') : t('earnFlow.holding.invested'),
          value: copLabel(new BigNumber(position.amount || 0)),
          testID: 'NeeruWithdrawReview/Invested',
        }
      : {
          label:
            breakdown.kind === 'renewedTerm'
              ? t('earnFlow.review.renewedHad')
              : t('earnFlow.holding.invested'),
          value: copLabel(breakdown.base),
          testID: 'NeeruWithdrawReview/Invested',
        },
  ]
  if (amountOnly) {
    rows.push({
      label: t('earnFlow.review.youLose'),
      value: lostEarnings ? `-${copLabel(lostEarnings)}` : '--',
      valueColor: Colors.errorDark,
      sub: t('earnFlow.review.yourEarnings'),
      testID: 'NeeruWithdrawReview/Lose',
    })
  } else {
    rows.push({
      label:
        breakdown.kind === 'renewedTerm'
          ? t('earnFlow.review.earnedThisTerm')
          : t('earnFlow.holding.earned'),
      value: shownInterest ? copLabel(shownInterest) : '--',
      valueColor: Colors.successDark,
      sub: isFlexUnder24h ? t('earnFlow.review.notYet24h') : undefined,
      testID: 'NeeruWithdrawReview/Earned',
    })
    if (isEarly) {
      rows.push({
        label: t('earnFlow.review.earlyCharge'),
        value: earlyCharge ? `-${copLabel(earlyCharge)}` : '--',
        valueColor: Colors.errorDark,
        sub: penaltyPercent
          ? t(
              earlier ? 'earnFlow.review.earlyChargeSubThisTerm' : 'earnFlow.review.earlyChargeSub',
              { percentage: penaltyPercent }
            )
          : undefined,
        testID: 'NeeruWithdrawReview/EarlyCharge',
      })
    }
  }
  rows.push({
    label: t('earnFlow.review.youGet'),
    value: receiveLabel,
    strong: true,
    sub: t('earnFlow.review.toPesos'),
    dividerBefore: true,
    testID: 'NeeruWithdrawReview/YouGet',
  })
  rows.push({
    label: t('reviewStep.networkFee'),
    value: fee ? t('reviewStep.feeApprox', { amount: fee.estimated }) : '--',
    sub: fee?.paidInPesos ? t('reviewStep.feeApart') : undefined,
    testID: 'NeeruWithdrawReview/Fee',
  })

  const ctaDisabled =
    noFeeBalance ||
    closeFee.loading ||
    otherCloseRunning ||
    renewalChecking ||
    renewedAlready ||
    renewalCheckFailed ||
    payoutUnknown
  const dangerCta = amountOnly || isEarly
  const ctaText = amountOnly
    ? t('neeruVaults.emergencyCloseSheet.secondaryCta', { amount: receiveLabel })
    : payoutUnknown
      ? t('earnFlow.holding.withdraw')
      : t('earnFlow.review.ctaWithdraw', { amount: receiveLabel })

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('review')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{heading}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
        <ReviewBox rows={rows} testID="NeeruWithdrawReview/Box" />
        {isEarly && !amountOnly && plazo.phase === 'running' && (
          <View style={styles.plazoCard} testID="NeeruWithdrawReview/Plazo">
            <Text style={styles.plazoDays}>
              {t('earnFlow.plazo.daysLeft', { count: plazo.daysToEnd })}
            </Text>
            <Text style={styles.note} testID="NeeruWithdrawReview/FreeFrom">
              {t('earnFlow.plazo.waitFree', {
                date: formatDayMonthYear(position.endTs * 1000, i18n),
              })}
            </Text>
            <PlazoBar state={plazo} size="small" />
          </View>
        )}
        {!isEarly && !amountOnly && (plazo.phase === 'free' || plazo.phase === 'renewing') && (
          <View style={styles.plazoCard} testID="NeeruWithdrawReview/Plazo">
            <View style={styles.plazoRow}>
              <MaturedPill label={t('earnFlow.plazo.matured')} />
              <Text style={styles.noCost}>{t('earnFlow.holding.noCost')}</Text>
            </View>
            {plazo.phase !== 'free' ? (
              <Text style={styles.note} testID="NeeruWithdrawReview/FreeLeft">
                {t('earnFlow.plazo.renewingSub')}
              </Text>
            ) : plazo.freeUntilTs !== null && plazo.daysToRenew !== null ? (
              <Text style={styles.note} testID="NeeruWithdrawReview/FreeLeft">
                {t('earnFlow.plazo.freeLeft', {
                  count: plazo.daysToRenew,
                  date: formatDayMonthYear(plazo.freeUntilTs * 1000, i18n),
                })}
              </Text>
            ) : null}
          </View>
        )}
        {isFlexUnder24h && !amountOnly && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            description={t('neeruVaults.closeSheet.flexUnder24hWarning', {
              count: flexHoursRemaining,
            })}
            testID="NeeruWithdrawReview/FlexUnder24h"
          />
        )}
        {amountOnly && (
          <InLineNotification
            variant={NotificationVariant.Error}
            description={
              lostEarnings
                ? t('earnFlow.review.loseWarning', { amount: copLabel(lostEarnings) })
                : t('earnFlow.review.loseWarningNoAmount')
            }
            testID="NeeruWithdrawReview/LoseWarning"
          />
        )}
        {payoutUnknown && (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t('earnFlow.review.payoutUpdating')}
            ctaLabel={payoutCheck === 'idle' ? t('earnFlow.plazo.retry') : undefined}
            onPressCta={payoutCheck === 'idle' ? refreshPayout : undefined}
            testID="NeeruWithdrawReview/PayoutUpdating"
          />
        )}
        {renewedAlready && (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t('earnFlow.plazo.renewedAlready')}
            testID="NeeruWithdrawReview/RenewedAlready"
          />
        )}
        {renewalCheckFailed && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            description={t('earnFlow.plazo.renewalCheckFailed')}
            ctaLabel={t('earnFlow.plazo.retry')}
            onPressCta={() => setRenewalCheck('requested')}
            testID="NeeruWithdrawReview/RenewalCheckFailed"
          />
        )}
        {listBehind && (
          <InLineNotification
            variant={NotificationVariant.Info}
            description={t('neeruVaults.listBehind')}
            testID="NeeruWithdrawReview/ListBehind"
          />
        )}
        {noFeeBalance && (
          <InLineNotification
            variant={NotificationVariant.Warning}
            description={t('earnFlow.amountStep.noFeeBalance')}
            ctaLabel={t('earnFlow.review.addFunds')}
            onPressCta={navigateToDeposit}
            testID="NeeruWithdrawReview/NoFeeBalance"
          />
        )}
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          {dangerCta ? (
            <>
              <Button
                text={t('earnFlow.review.notYet')}
                onPress={navigateBack}
                size={BtnSizes.FULL}
                testID="NeeruWithdrawReview/NotYet"
              />
              <Button
                text={ctaText}
                onPress={submit}
                type={BtnTypes.DANGER}
                size={BtnSizes.FULL}
                disabled={ctaDisabled}
                style={styles.secondButton}
                testID="NeeruWithdrawReview/Confirm"
              />
            </>
          ) : (
            <>
              <Button
                text={ctaText}
                onPress={submit}
                size={BtnSizes.FULL}
                disabled={ctaDisabled}
                showLoading={closeFee.loading}
                testID="NeeruWithdrawReview/Confirm"
              />
              <Button
                text={t('cancel')}
                onPress={navigateBack}
                type={BtnTypes.TERTIARY}
                size={BtnSizes.FULL}
                style={styles.secondButton}
                testID="NeeruWithdrawReview/Cancel"
              />
            </>
          )}
        </StickyCtaBottom>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  resultContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: -Spacing.Smallest8,
  },
  note: {
    ...typeScale.bodySmall,
    color: Colors.black,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
  plazoCard: {
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: 12,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  plazoDays: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
  },
  plazoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  noCost: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.successDark,
  },
})
