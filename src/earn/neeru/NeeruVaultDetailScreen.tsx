import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import { copBalanceLabel, copLabel } from 'src/bridgeramp/display'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import TokenIcon from 'src/components/TokenIcon'
import ExpandableRow from 'src/components/ExpandableRow'
import InvestmentRow from 'src/earn/components/InvestmentRow'
import ProviderLinks from 'src/earn/components/ProviderLinks'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import RulesSteps from 'src/earn/components/RulesSteps'
import {
  FLEXIBLE_CATEGORY,
  formatRate,
  nextExit,
  copOrDash,
  positionBreakdown,
  positionValue,
  sumPositions,
  termDays,
  termLabel,
  termRateEa,
} from 'src/earn/investments'
import { PlazoRowStatus } from 'src/earn/neeru/PlazoParts'
import {
  catalogueFreeWindowSecs,
  neeruCatalogueCategoryByIdSelector,
  neeruCategoryMinAmountSelector,
  neeruPenaltyPercentSelector,
} from 'src/earn/neeru/configSelectors'
import { plazoState } from 'src/earn/neeru/plazoState'
import { useNeeruTerms } from 'src/earn/neeru/useNeeruTerms'
import { categoryIdFromPositionId } from 'src/earn/neeru/constants'
import {
  neeruFetchStatusSelector,
  neeruPositionsByCategorySelector,
} from 'src/earn/neeru/selectors'
import { fetchPositionsStart } from 'src/earn/neeru/slice'
import { investmentProvider } from 'src/earn/providers'
import { isPoolOffered } from 'src/earn/useInvestments'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { EarnPosition } from 'src/positions/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm, useDollarUsdBalance } from 'src/tokens/hooks'
import { formatDayMonthYear } from 'src/utils/time'

type Props = NativeStackScreenProps<StackParamList, Screens.NeeruVaultDetail>

// Interest of the penalty example ("con COP$1.000 de intereses, pagas ..."). Copy only.
const PENALTY_EXAMPLE_INTEREST = 1000
// Days the Flexible example and estimate use, as the design says.
const FLEXIBLE_EXAMPLE_DAYS = 30

function useStartDeposit(pool: EarnPosition) {
  const copm = useCOPm()
  const dollarUsd = useDollarUsdBalance()
  return (step: { current: number; total: number }, returnTo?: 'detail') => {
    const hasPesos = !!copm?.balance?.gt(0)
    AppAnalytics.track(EarnEvents.earn_pool_info_tap_deposit, {
      poolId: pool.positionId,
      providerId: pool.appId,
      networkId: pool.networkId,
      depositTokenId: pool.dataProps.depositTokenId,
      hasDepositToken: hasPesos,
      hasTokensOnSameNetwork: dollarUsd.gt(0),
      hasTokensOnOtherNetworks: false,
    })
    if (hasPesos) {
      navigate(Screens.EarnEnterAmount, { pool, mode: 'deposit', step, returnTo })
    } else {
      navigate(Screens.EarnBeforeDeposit, { pool })
    }
  }
}

export function PositionRows({
  positions,
  pool,
  onPress,
}: {
  positions: NeeruIndividualPosition[]
  pool: EarnPosition
  onPress: (position: NeeruIndividualPosition) => void
}) {
  const { t, i18n } = useTranslation()
  const copm = useCOPm()
  const icon = copm ? <TokenIcon token={copm} /> : null
  const nowSeconds = Math.floor(Date.now() / 1000)
  const catalogue = useSelector((state) => state.neeruConfig.catalogue)
  return (
    <View>
      {positions.map((position) => {
        const date = formatDayMonthYear(position.startTs * 1000, i18n)
        const total = copOrDash(positionValue(position), copBalanceLabel)
        const breakdown = positionBreakdown(position)
        const interest = breakdown.interest
        return (
          <InvestmentRow
            key={position.positionId}
            variant="holding"
            icon={icon}
            title={date}
            amount={total}
            detail={t(
              breakdown.kind === 'renewedTerm'
                ? 'earnFlow.holding.renewedHad'
                : 'earnFlow.holding.investedAmount',
              { amount: copBalanceLabel(breakdown.base) }
            )}
            earned={
              interest?.gt(0)
                ? t(
                    breakdown.kind === 'renewedTerm'
                      ? 'earnFlow.plazo.earnedThisTerm'
                      : 'earnFlow.plazo.earned',
                    { amount: copLabel(interest) }
                  )
                : undefined
            }
            footer={
              position.category === FLEXIBLE_CATEGORY ? undefined : (
                <PlazoRowStatus
                  state={plazoState(
                    position,
                    nowSeconds,
                    catalogueFreeWindowSecs(catalogue, position.category)
                  )}
                  testID={`NeeruVaultDetail/Position/${position.positionId}/plazo`}
                />
              )
            }
            onPress={() => onPress(position)}
            accessibilityLabel={`${date}, ${total}`}
            testID={`NeeruVaultDetail/Position/${position.positionId}`}
          />
        )
      })}
    </View>
  )
}

export default function NeeruVaultDetailScreen({ navigation, route }: Props) {
  const { pool } = route.params
  const { t, i18n } = useTranslation()
  const dispatch = useDispatch()
  const fetchStatus = useSelector(neeruFetchStatusSelector)
  const byCategory = useSelector(neeruPositionsByCategorySelector)
  const categoryId = categoryIdFromPositionId(pool.positionId)
  const catalogueCategory = useSelector((state) =>
    categoryId !== null ? neeruCatalogueCategoryByIdSelector(state, categoryId) : null
  )
  const terms = useNeeruTerms(categoryId)
  const penaltyPercent = useSelector((state) => neeruPenaltyPercentSelector(state, categoryId))
  const minAmount = useSelector((state) =>
    categoryId !== null ? neeruCategoryMinAmountSelector(state, categoryId) : null
  )
  const provider = investmentProvider(pool)
  const startDeposit = useStartDeposit(pool)
  const rulesRef = useRef<BottomSheetModalRefType>(null)

  useEffect(() => {
    dispatch(fetchPositionsStart())
  }, [dispatch])

  const positions = useMemo(
    () =>
      categoryId === null
        ? []
        : [...(byCategory[categoryId] ?? [])]
            .filter((p) => !p.optimistic)
            .sort((a, b) => a.startTs - b.startTs),
    [byCategory, categoryId]
  )
  const label = categoryId === null ? '' : termLabel(t, categoryId, pool, catalogueCategory?.secs)
  const hasPositions = positions.length > 0

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: hasPositions ? label : t('earnFlow.intro.title'),
    })
  }, [navigation, hasPositions, label, t])

  if (categoryId === null) {
    return null
  }

  const isFlexible = categoryId === FLEXIBLE_CATEGORY
  const rate = termRateEa(catalogueCategory, pool)
  const rateText =
    rate !== null ? t('earnFlow.poolCard.percentageEa', { percentage: formatRate(rate) }) : '--'
  const days = isFlexible ? FLEXIBLE_EXAMPLE_DAYS : termDays(catalogueCategory?.secs)
  const exitTs = days !== null ? Date.now() + days * 86400 * 1000 : null
  const exitDate = exitTs !== null ? formatDayMonthYear(exitTs, i18n) : '--'
  const failed = fetchStatus === 'error' && !hasPositions
  const offered = isPoolOffered(pool)

  const openRules = () => rulesRef.current?.snapToIndex(0)
  const refresh = () => dispatch(fetchPositionsStart())

  let body: React.ReactNode
  let footer: React.ReactNode
  if (failed) {
    body = (
      <>
        <Text style={styles.heading}>
          {isFlexible
            ? t('neeruVaults.myPoolsSections.flexible')
            : t('earnFlow.holding.titleTerm', { term: label })}
        </Text>
        <ReviewBox
          rows={[
            { label: t('earnFlow.intro.rateLabel'), value: rateText },
            {
              label: t('neeruVaults.positionCard.maturity'),
              value: isFlexible ? t('earnFlow.holding.anytime') : label,
            },
          ]}
        />
        <InLineNotification
          variant={NotificationVariant.Error}
          title={t('earnFlow.holding.loadErrorTitle')}
          description={t('earnFlow.home.errorDescription')}
          ctaLabel={t('statusStep.retry')}
          onPressCta={refresh}
          testID="NeeruVaultDetail/LoadError"
        />
      </>
    )
    footer = offered ? (
      <Button
        text={t('earnFlow.hub.investMore')}
        onPress={() => startDeposit({ current: 1, total: 2 }, 'detail')}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        testID="NeeruVaultDetail.DepositCta"
      />
    ) : null
  } else if (hasPositions) {
    const { total, earned } = sumPositions(positions)
    const invested = positions.reduce(
      (acc, p) => acc.plus(positionBreakdown(p).base),
      new BigNumber(0)
    )
    const next = isFlexible ? null : nextExit(positions, Math.floor(Date.now() / 1000))
    const rows: ReviewBoxRow[] = [
      {
        label: t('earnFlow.holding.haveHere'),
        value: copOrDash(total, copBalanceLabel),
        strong: true,
        testID: 'NeeruVaultDetail/Total',
      },
      {
        label: t('earnFlow.holding.invested'),
        value: copBalanceLabel(invested),
        testID: 'NeeruVaultDetail/Invested',
      },
      {
        label: t('earnFlow.holding.earned'),
        value: earned ? `+${copLabel(earned)}` : '--',
        valueColor: Colors.successDark,
      },
    ]
    if (isFlexible) {
      rows.push(
        { label: t('earnFlow.intro.rateLabel'), value: rateText, dividerBefore: true },
        { label: t('neeruVaults.positionCard.maturity'), value: t('earnFlow.holding.anytime') }
      )
    } else if (next) {
      rows.push({
        label: t('earnFlow.hub.nextExit'),
        value: formatDayMonthYear(next.endTs * 1000, i18n),
        dividerBefore: true,
      })
    }
    const openPosition = (position: NeeruIndividualPosition) =>
      navigate(Screens.NeeruManagePosition, { position, pool })
    body = (
      <>
        <View>
          <Text style={styles.heading}>
            {isFlexible
              ? t('neeruVaults.myPoolsSections.flexible')
              : t('earnFlow.holding.titleTerm', { term: label })}
          </Text>
          {isFlexible && (
            <Text style={styles.subheading}>{t('earnFlow.holding.flexSubtitle')}</Text>
          )}
        </View>
        <ReviewBox rows={rows} testID="NeeruVaultDetail/Holdings" />
        <View>
          <Text style={styles.sectionLabel}>
            {t('earnFlow.holding.listTitleTerm', { term: label })}
          </Text>
          <PositionRows positions={positions} pool={pool} onPress={openPosition} />
        </View>
        <TextButton onPress={openRules} style={styles.textButton} testID="NeeruVaultDetail/Rules">
          {t('earnFlow.intro.seeRules')}
        </TextButton>
      </>
    )
    footer = isFlexible ? (
      <>
        <Button
          text={t('earnFlow.holding.withdraw')}
          onPress={() =>
            positions.length === 1
              ? openPosition(positions[0])
              : navigate(Screens.NeeruWithdrawChoose, { pool })
          }
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID="NeeruVaultDetail/Withdraw"
        />
        {offered && (
          <Button
            text={t('earnFlow.hub.investMore')}
            onPress={() => startDeposit({ current: 1, total: 2 }, 'detail')}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="NeeruVaultDetail.DepositCta"
          />
        )}
      </>
    ) : offered ? (
      <Button
        text={t('earnFlow.hub.investMore')}
        onPress={() => startDeposit({ current: 1, total: 2 }, 'detail')}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        testID="NeeruVaultDetail.DepositCta"
      />
    ) : null
  } else {
    const rows: ReviewBoxRow[] = [
      {
        label: t('earnFlow.intro.rateLabel'),
        value: rateText,
        strong: true,
        testID: 'NeeruVaultDetail/Rate',
      },
    ]
    if (isFlexible) {
      rows.push({
        label: t('earnFlow.review.withdraws'),
        value: t('earnFlow.intro.withdrawAnytime'),
      })
    } else {
      rows.push(
        { label: t('earnFlow.intro.matures'), value: exitDate, testID: 'NeeruVaultDetail/Matures' },
        {
          label: t('earnFlow.review.ifEarly'),
          value:
            terms.percentage !== null
              ? t('earnFlow.review.penaltyPercent', { percentage: terms.percentage })
              : t('earnFlow.review.hasPenalty'),
          testID: 'NeeruVaultDetail/IfEarly',
        }
      )
    }
    if (minAmount !== null) {
      rows.push({
        label: t('earnFlow.intro.minimum'),
        value: copLabel(minAmount),
        testID: 'NeeruVaultDetail/Minimum',
      })
    }
    const penaltyLines =
      penaltyPercent !== null && terms.percentage !== null
        ? [
            t('earnFlow.intro.penaltyBody', { percentage: terms.percentage }),
            t('earnFlow.intro.penaltyExample', {
              interest: copLabel(PENALTY_EXAMPLE_INTEREST),
              charge: copLabel(
                new BigNumber(PENALTY_EXAMPLE_INTEREST).times(penaltyPercent).div(100)
              ),
            }),
          ]
        : [t('earnFlow.intro.penaltyBodyNoFigure')]
    const renewalLines = [
      `${
        terms.freeDays !== null
          ? t('earnFlow.rules.freeWindow', { days: terms.freeDays })
          : t('earnFlow.rules.freeWindowNoDays')
      } ${t('earnFlow.rules.noInterestInWindow')}`,
      t('earnFlow.intro.renewalRenews', { term: label }),
    ]
    body = (
      <View testID="NeeruVaultDetail.EmptyState" style={styles.section}>
        <StepProgress step={1} totalSteps={3} />
        <View>
          <Text style={styles.heading}>
            {isFlexible
              ? t('earnFlow.intro.questionFlex')
              : t('earnFlow.intro.questionTerm', { term: label })}
          </Text>
          {provider && (
            <Text style={styles.subheading} testID="NeeruVaultDetail/Provider">
              {t('earnFlow.intro.byProvider', { provider: provider.name })}
            </Text>
          )}
        </View>
        <ReviewBox rows={rows} testID="NeeruVaultDetail/Summary" />
        <View>
          {!isFlexible && (
            <ExpandableRow
              title={t('earnFlow.intro.penaltyTitle')}
              lines={penaltyLines}
              testID="NeeruVaultDetail/Penalty"
            />
          )}
          {!isFlexible && (
            <ExpandableRow
              title={t('earnFlow.intro.renewalTitle')}
              lines={renewalLines}
              testID="NeeruVaultDetail/Renewal"
            />
          )}
          {provider && (
            <ExpandableRow
              title={t('earnFlow.intro.aboutTitle', { provider: provider.name })}
              lines={[
                t('earnFlow.intro.aboutBody', { provider: provider.name }),
                isFlexible ? t('earnFlow.intro.aboutRateFlex') : t('earnFlow.intro.aboutRate'),
              ]}
              testID="NeeruVaultDetail/About"
            />
          )}
          <ExpandableRow
            title={t('earnFlow.intro.conditionsTitle')}
            lines={[t('earnFlow.intro.conditionsWhole')]}
            testID="NeeruVaultDetail/Conditions"
          >
            {provider && <ProviderLinks provider={provider} testID="NeeruVaultDetail/Links" />}
          </ExpandableRow>
        </View>
      </View>
    )
    footer = offered ? (
      <Button
        text={
          isFlexible ? t('earnFlow.intro.ctaFlex') : t('earnFlow.intro.ctaTerm', { term: label })
        }
        onPress={() => startDeposit({ current: 2, total: 3 })}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        testID="NeeruVaultDetail.DepositCta"
      />
    ) : null
  }

  const termDaysCount = termDays(catalogueCategory?.secs)
  const rulesList = isFlexible
    ? [t('earnFlow.rules.flex1'), t('earnFlow.rules.flex2'), t('earnFlow.rules.flex3')]
    : [
        t('earnFlow.rules.term1', { term: label }),
        terms.freeDays !== null
          ? t('earnFlow.rules.term2', { term: label, days: terms.freeDays })
          : t('earnFlow.rules.term2NoDays', { term: label }),
        terms.freeDays !== null
          ? t('earnFlow.rules.term3', { term: label, days: terms.freeDays })
          : t('earnFlow.rules.term3NoDays', { term: label }),
        terms.percentage !== null
          ? t('earnFlow.rules.term4', { days: termDaysCount ?? '--', percentage: terms.percentage })
          : t('earnFlow.rules.term4NoFigure', { days: termDaysCount ?? '--' }),
        t('earnFlow.rules.term5'),
      ]

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={fetchStatus === 'loading'} onRefresh={refresh} />
        }
      >
        {body}
      </ScrollView>
      {footer && <StickyCtaBottom>{footer}</StickyCtaBottom>}
      <BottomSheet
        forwardedRef={rulesRef}
        title={
          isFlexible
            ? t('earnFlow.rules.flexTitle')
            : t('earnFlow.rules.titleTerm', { term: label })
        }
        titleStyle={styles.sheetTitle}
        testId="NeeruVaultDetail/RulesSheet"
      >
        <View style={styles.section}>
          <RulesSteps rules={rulesList} />
          <Button
            text={t('earnFlow.poolInfoScreen.infoBottomSheet.gotIt')}
            onPress={() => rulesRef.current?.close()}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="NeeruVaultDetail/RulesSheet/GotIt"
          />
        </View>
      </BottomSheet>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.white },
  content: { padding: Spacing.Regular16, gap: Spacing.Thick24, flexGrow: 1 },
  section: { gap: Spacing.Thick24 },
  heading: { ...typeScale.titleSmall, color: Colors.black },
  subheading: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  sectionLabel: { ...typeScale.labelSmall, color: Colors.gray4 },
  textButton: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  sheetTitle: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
})
