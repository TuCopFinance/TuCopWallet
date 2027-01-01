import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import LinearGradient from 'react-native-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { copBalanceLabel, copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import ExpandableRow from 'src/components/ExpandableRow'
import ProviderLinks from 'src/earn/components/ProviderLinks'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import {
  copOrDash,
  formatRate,
  hasEarlierTerms,
  positionBreakdown,
  positionValue,
  termLabel,
  termRateEa,
} from 'src/earn/investments'
import { MaturedPill, PlazoBar } from 'src/earn/neeru/PlazoParts'
import {
  catalogueFreeWindowSecs,
  neeruCatalogueCategoryByIdSelector,
} from 'src/earn/neeru/configSelectors'
import { plazoState } from 'src/earn/neeru/plazoState'
import { fetchPositionsStart } from 'src/earn/neeru/slice'
import { useNeeruTerms } from 'src/earn/neeru/useNeeruTerms'
import {
  neeruClosedPositionIdsSelector,
  neeruListBehindSelector,
  neeruPositionsSelector,
} from 'src/earn/neeru/selectors'
import { useNowSeconds } from 'src/earn/neeru/useNowSeconds'
import { useRefreshPositionsOnReturn } from 'src/earn/neeru/useRefreshPositionsOnReturn'
import { investmentProvider } from 'src/earn/providers'
import { isPoolOffered } from 'src/earn/useInvestments'
import { formatPercent } from 'src/tucopramp/format'
import i18n from 'src/i18n'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { formatDayMonthYear, formatHourMinute } from 'src/utils/time'

type Props = NativeStackScreenProps<StackParamList, Screens.NeeruManagePosition>

// "Tu inversion": one Pesos position with its value, where its term stands
// and what happens next. The withdraw itself is reviewed on NeeruWithdrawReview.
// Amounts come from the backend; the device clock only drives the countdown.
export default function NeeruManagePositionScreen({ route, navigation }: Props) {
  const { pool } = route.params
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const positions = useSelector(neeruPositionsSelector)
  // The param is a snapshot from when the screen was opened; prefer the
  // latest fetched values for the same position.
  const position =
    positions.find((p) => p.positionId === route.params.position.positionId) ??
    route.params.position
  const catalogueCategory = useSelector((state) =>
    neeruCatalogueCategoryByIdSelector(state, position.category)
  )
  const terms = useNeeruTerms(position.category)
  const catalogueWindowSecs = useSelector((state) =>
    catalogueFreeWindowSecs(state.neeruConfig.catalogue, position.category)
  )
  // The position's own window wins over the catalogue's current one; when it
  // is not whole days the note goes without a figure.
  const ownWindowSecs =
    position.freeUntilTs !== undefined ? position.freeUntilTs - position.endTs : null
  const freeDays =
    ownWindowSecs === null
      ? terms.freeDays
      : ownWindowSecs > 0 && ownWindowSecs % 86400 === 0
        ? ownWindowSecs / 86400
        : null
  const alreadyClosed = useSelector(neeruClosedPositionIdsSelector).includes(position.positionId)

  const nowSeconds = useNowSeconds(navigation)
  const listBehind = useSelector((s) => neeruListBehindSelector(s, nowSeconds * 1000))
  const dispatch = useDispatch()
  React.useEffect(() => {
    if (listBehind) dispatch(fetchPositionsStart())
  }, [listBehind, nowSeconds, dispatch])
  const state = plazoState(position, nowSeconds, catalogueWindowSecs)
  const { phase } = state
  // The saved status only moves after a fetch, so the clock crossing the end of
  // the term or of the free window is what asks for one.
  useRefreshPositionsOnReturn(
    `${phase}:${nowSeconds >= position.endTs ? 1 : 0}${
      position.freeUntilTs !== undefined && nowSeconds >= position.freeUntilTs ? 1 : 0
    }`
  )
  const isFlexible = phase === 'flexible'
  const matured = phase === 'free' || phase === 'renewing'
  const termName = termLabel(t, position.category, pool, catalogueCategory?.secs)
  const rate = termRateEa(catalogueCategory, pool)
  const rateText = rate !== null ? t('earnFlow.review.rateEa', { rate: formatRate(rate) }) : null
  const date = (secs: number) => formatDayMonthYear(secs * 1000, i18n)
  const time = (secs: number) => formatHourMinute(secs * 1000, i18n)
  const payout = position.currentPayoutIfClosed
  // The backend sends null amounts when it could not read the contract.
  const payoutTotal = payout.total != null ? new BigNumber(payout.total) : null
  const provider = investmentProvider(pool)
  const byProvider = provider ? t('earnFlow.intro.byProvider', { provider: provider.name }) : null

  const breakdown = positionBreakdown(position)
  const investedLine =
    breakdown.kind === 'renewedTerm'
      ? t('earnFlow.holding.renewedHad', { amount: copBalanceLabel(breakdown.base) })
      : t('earnFlow.holding.investedAmount', { amount: copBalanceLabel(breakdown.base) })
  const earnedKey =
    breakdown.kind === 'renewedTerm' ? 'earnFlow.plazo.earnedThisTerm' : 'earnFlow.plazo.earned'

  const title = isFlexible
    ? t('earnFlow.holding.positionTitleFlex')
    : t('earnFlow.holding.positionTitleTerm', { term: termName })
  let dateLine: string
  if (matured) {
    dateLine = t('earnFlow.holding.maturedOn', { date: date(position.endTs) })
  } else if (state.renewed) {
    dateLine = t('earnFlow.plazo.renewedOn', { date: date(position.startTs) })
  } else {
    dateLine = t('earnFlow.holding.openedOn', { date: date(position.startTs) })
  }

  // The charge is the backend's own two figures; nothing else is worked out here.
  const penalty =
    payout.interest != null && payout.interestAfterPenalty != null
      ? new BigNumber(payout.interest).minus(payout.interestAfterPenalty)
      : null
  const penaltyPct =
    payout.penaltyBps != null && payout.penaltyBps > 0
      ? formatPercent(payout.penaltyBps / 100)
      : null
  const penaltyKnown = penalty !== null && penalty.isFinite()
  const penaltyLines = [
    ...(!penaltyKnown
      ? [t('earnFlow.plazo.penaltyPartToday')]
      : penalty.gt(0)
        ? [
            penaltyPct !== null
              ? t(
                  hasEarlierTerms(breakdown)
                    ? 'earnFlow.plazo.penaltyTodayThisTerm'
                    : 'earnFlow.plazo.penaltyToday',
                  { penalty: copLabel(penalty), percentage: penaltyPct }
                )
              : t(
                  hasEarlierTerms(breakdown)
                    ? 'earnFlow.plazo.penaltyTodayNoPctThisTerm'
                    : 'earnFlow.plazo.penaltyTodayNoPct',
                  { penalty: copLabel(penalty) }
                ),
          ]
        : []),
    t('earnFlow.plazo.freeFromDate', { date: date(position.endTs) }),
  ]
  const renewalLines: string[] = []
  if (phase === 'running') {
    if (state.renewed && state.previousAmount) {
      renewalLines.push(
        position.renewalInterestAdded
          ? t('earnFlow.plazo.renewedLine', {
              previous: copLabel(state.previousAmount),
              earned: copLabel(new BigNumber(position.renewalInterestAdded)),
              date: date(position.startTs),
            })
          : t('earnFlow.plazo.renewedLineNoEarned', {
              previous: copLabel(state.previousAmount),
              date: date(position.startTs),
            })
      )
    }
    renewalLines.push(
      freeDays !== null
        ? t('earnFlow.rules.freeWindow', { days: freeDays })
        : t('earnFlow.rules.freeWindowNoDays'),
      t('earnFlow.rules.noInterestInWindow'),
      t('earnFlow.intro.renewalRenews', { term: termName })
    )
  } else if (phase === 'free') {
    renewalLines.push(
      state.freeUntilTs !== null
        ? t('earnFlow.plazo.renewsBefore', { date: date(state.freeUntilTs), term: termName })
        : t('earnFlow.intro.renewalRenews', { term: termName }),
      t('earnFlow.rules.noInterestInWindow')
    )
  } else if (phase === 'renewing') {
    renewalLines.push(t('earnFlow.plazo.renewingSub'))
  }

  const investMore = () =>
    navigate(Screens.EarnEnterAmount, {
      pool,
      mode: 'deposit',
      step: { current: 1, total: 2 },
    })
  const withdraw = () => navigate(Screens.NeeruWithdrawReview, { position, pool })

  const flexRows: ReviewBoxRow[] = [
    {
      label: t('earnFlow.holding.available'),
      value: t('earnFlow.holding.anytime'),
      sub: t('earnFlow.holding.noCost'),
      testID: 'NeeruManagePosition/Available',
    },
    {
      label: t('earnFlow.holding.estimatedReturn'),
      value: rateText ?? '--',
      testID: 'NeeruManagePosition/Rate',
    },
  ]

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={termName}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle} testID="NeeruManagePosition/DateLine">
            {byProvider ?? dateLine}
          </Text>
        </View>
        <LinearGradient
          colors={[
            Colors.balanceCardBlueStart,
            Colors.balanceCardBlueMid,
            Colors.balanceCardBlueEnd,
          ]}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.card}
        >
          <Text style={styles.cardLabel}>{t('earnFlow.holding.haveHere')}</Text>
          <Text style={styles.cardAmount} testID="NeeruManagePosition/HaveHere">
            {copOrDash(positionValue(position), copBalanceLabel)}
          </Text>
          <View style={styles.cardRow}>
            <Text style={styles.cardLabel} testID="NeeruManagePosition/Invested">
              {investedLine}
            </Text>
            <Text style={styles.cardEarned} testID="NeeruManagePosition/Earned">
              {breakdown.interest?.isFinite()
                ? t(earnedKey, { amount: copLabel(breakdown.interest) })
                : '--'}
            </Text>
            {!matured && !!rateText && (
              <Text style={styles.cardLabel} testID="NeeruManagePosition/CardRate">
                {rateText}
              </Text>
            )}
          </View>
          {!!breakdown.prior && (
            <Text style={styles.cardLabel} testID="NeeruManagePosition/Capitalized">
              {t('earnFlow.plazo.capitalizedPrior', { amount: copLabel(breakdown.prior) })}
            </Text>
          )}
          {!isFlexible && payout.isEarly && !!payoutTotal?.isFinite() && (
            <Text style={styles.cardLabel} testID="NeeruManagePosition/IfWithdrawToday">
              {t('earnFlow.plazo.ifWithdrawToday', { amount: copLabel(payoutTotal) })}
            </Text>
          )}
        </LinearGradient>

        {isFlexible ? (
          <ReviewBox rows={flexRows} testID="NeeruManagePosition/Box" />
        ) : (
          <View style={styles.plazo} testID={`NeeruManagePosition/Phase/${phase}`}>
            <StateHeadline state={state} endTs={position.endTs} date={date} time={time} />
            <PlazoBar state={state} size="big" testID="NeeruManagePosition/Bar" />
            <View style={styles.dates}>
              <DateColumn
                label={
                  state.renewed ? t('earnFlow.plazo.datesRenewed') : t('earnFlow.plazo.datesOpened')
                }
                value={date(position.startTs)}
              />
              <DateColumn
                label={matured ? t('earnFlow.plazo.datesEnded') : t('earnFlow.plazo.datesEnds')}
                value={date(position.endTs)}
                color={matured ? Colors.successDark : undefined}
                align="center"
              />
              {state.freeUntilTs !== null && (
                <DateColumn
                  label={t('earnFlow.plazo.datesRenews')}
                  value={date(state.freeUntilTs)}
                  align="right"
                />
              )}
            </View>
          </View>
        )}
        <View testID="NeeruManagePosition/Rows">
          {phase === 'running' && (
            <ExpandableRow
              title={t('earnFlow.intro.penaltyTitle')}
              lines={penaltyLines}
              testID="NeeruManagePosition/Penalty"
            />
          )}
          {renewalLines.length > 0 && (
            <ExpandableRow
              title={t('earnFlow.intro.renewalTitle')}
              lines={renewalLines}
              testID="NeeruManagePosition/Renewal"
            />
          )}
          <ExpandableRow
            title={t('earnFlow.intro.conditionsTitle')}
            lines={[t('earnFlow.intro.conditionsWhole')]}
            testID="NeeruManagePosition/Conditions"
          >
            {!!provider && <ProviderLinks provider={provider} testID="NeeruManagePosition/Links" />}
          </ExpandableRow>
        </View>
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          {listBehind && !alreadyClosed && (
            <Text style={styles.closedNote} testID="NeeruManagePosition/ListBehind">
              {t('neeruVaults.listBehind')}
            </Text>
          )}
          {alreadyClosed ? (
            <>
              <Text style={styles.closedNote} testID="NeeruManagePosition/AlreadyClosed">
                {t('neeruVaults.errors.positionAlreadyClosed')}
              </Text>
              <Button
                text={t('goBack')}
                onPress={navigateBack}
                size={BtnSizes.FULL}
                testID="NeeruManagePosition/Back"
              />
            </>
          ) : phase === 'running' ? (
            <>
              {isPoolOffered(pool) && (
                <Button
                  text={t('earnFlow.hub.investMore')}
                  onPress={investMore}
                  size={BtnSizes.FULL}
                  testID="NeeruManagePosition/InvestMore"
                />
              )}
              <Button
                text={t('earnFlow.holding.withdrawEarly')}
                onPress={withdraw}
                type={BtnTypes.SECONDARY}
                size={BtnSizes.FULL}
                style={isPoolOffered(pool) ? styles.secondButton : undefined}
                testID="NeeruManagePosition/Withdraw"
              />
            </>
          ) : (
            <>
              <Button
                text={
                  isFlexible || !payoutTotal?.isFinite()
                    ? t('earnFlow.holding.withdraw')
                    : payoutTotal?.isFinite()
                      ? t('earnFlow.review.ctaWithdraw', { amount: copLabel(payoutTotal) })
                      : t('earnFlow.holding.withdraw')
                }
                onPress={withdraw}
                size={BtnSizes.FULL}
                testID="NeeruManagePosition/Withdraw"
              />
              {phase === 'free' && state.lastDay ? (
                <Button
                  text={t('earnFlow.plazo.letRenew')}
                  onPress={navigateBack}
                  type={BtnTypes.SECONDARY}
                  size={BtnSizes.FULL}
                  style={styles.secondButton}
                  testID="NeeruManagePosition/LetRenew"
                />
              ) : (
                <Button
                  text={t('earnFlow.hub.investMore')}
                  onPress={investMore}
                  type={BtnTypes.SECONDARY}
                  size={BtnSizes.FULL}
                  style={styles.secondButton}
                  testID="NeeruManagePosition/InvestMore"
                />
              )}
            </>
          )}
        </StickyCtaBottom>
      </View>
    </Screen>
  )
}

function StateHeadline({
  state,
  endTs,
  date,
  time,
}: {
  state: ReturnType<typeof plazoState>
  endTs: number
  date: (secs: number) => string
  time: (secs: number) => string
}) {
  const { t } = useTranslation()
  if (state.phase === 'free') {
    return (
      <View testID="NeeruManagePosition/Headline">
        <View style={styles.headlineRow}>
          <MaturedPill label={t('earnFlow.plazo.matured')} />
          <Text style={styles.renews}>
            {state.lastDay
              ? t('earnFlow.plazo.renewsToday')
              : state.daysToRenew !== null
                ? t('earnFlow.plazo.renewsIn', { count: state.daysToRenew })
                : t('earnFlow.plazo.noCostLimited')}
          </Text>
        </View>
        {state.freeUntilTs !== null && (
          <Text style={styles.headlineSub}>
            {state.lastDay
              ? t('earnFlow.plazo.lastDaySub', { time: time(state.freeUntilTs) })
              : t('earnFlow.plazo.freeUntil', {
                  date: date(state.freeUntilTs),
                  time: time(state.freeUntilTs),
                })}
          </Text>
        )}
      </View>
    )
  }
  if (state.phase === 'renewing') {
    return (
      <View testID="NeeruManagePosition/Headline">
        <Text style={styles.renews}>{t('earnFlow.plazo.renewing')}</Text>
      </View>
    )
  }
  return (
    <View testID="NeeruManagePosition/Headline">
      {state.renewed && (
        <View style={styles.renewedPill} testID="NeeruManagePosition/Renewed">
          <Text style={styles.renewedPillText}>{t('earnFlow.plazo.renewed')}</Text>
        </View>
      )}
      <Text style={styles.daysLeft}>
        {t('earnFlow.plazo.daysLeft', { count: state.daysToEnd })}
      </Text>
      <Text style={styles.headlineSub}>{t('earnFlow.plazo.untilEnd', { date: date(endTs) })}</Text>
    </View>
  )
}

function DateColumn({
  label,
  value,
  color,
  align = 'left',
}: {
  label: string
  value: string
  color?: string
  align?: 'left' | 'center' | 'right'
}) {
  return (
    <View style={styles.dateColumn}>
      <Text style={[styles.dateLabel, { textAlign: align }]}>{label}</Text>
      <Text style={[styles.dateValue, { textAlign: align }, color ? { color } : null]}>
        {value}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  closedNote: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Regular16,
  },
  content: {
    paddingHorizontal: Spacing.Regular16,
    paddingBottom: Spacing.Thick24,
    gap: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: Spacing.Tiny4,
  },
  card: {
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  cardLabel: {
    ...typeScale.bodySmall,
    color: Colors.plazoCardLabel,
  },
  cardAmount: {
    ...typeScale.titleLarge,
    fontWeight: '700',
    color: Colors.white,
  },
  cardRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: Spacing.Small12,
    rowGap: Spacing.Tiny4,
    marginTop: Spacing.Tiny4,
  },
  cardEarned: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.plazoCardEarned,
  },
  plazo: {
    gap: Spacing.Regular16,
  },
  headlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.Smallest8,
  },
  daysLeft: {
    ...typeScale.titleSmall,
    fontWeight: '700',
    color: Colors.primary,
  },
  renews: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.warningDark,
  },
  headlineSub: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: Spacing.Tiny4,
  },
  renewedPill: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.primary10,
    borderRadius: 100,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
    marginBottom: Spacing.Tiny4,
  },
  renewedPillText: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.primary,
  },
  dates: {
    flexDirection: 'row',
    gap: Spacing.Smallest8,
  },
  dateColumn: {
    flex: 1,
  },
  dateLabel: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  dateValue: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.black,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
})
