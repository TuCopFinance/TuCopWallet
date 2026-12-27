import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import { intervalToDuration } from 'date-fns'
import React, { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import { EarnCommonProperties } from 'src/analytics/Properties'
import { copBalanceLabel, usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { LabelValueRow } from 'src/components/Row'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import RulesSteps from 'src/earn/components/RulesSteps'
import { estimateEarnings, formatRate, usdToCop } from 'src/earn/investments'
import { isPoolOffered, useDollarFunds } from 'src/earn/useInvestments'
import { getTotalYieldRate } from 'src/earn/utils'
import OpenLinkIcon from 'src/icons/actions/OpenLinkIcon'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { EarnPosition } from 'src/positions/types'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm, useDollarUsdBalance, useTokenInfo } from 'src/tokens/hooks'
import { navigateToURI } from 'src/utils/linking'
import { formattedDuration } from 'src/utils/time'

type Props = NativeStackScreenProps<StackParamList, Screens.EarnPoolInfoScreen>

const EXAMPLE_AMOUNT_USD = 20

// Dolares Flexible (redesign v5): intro and invest step 1 of 3 with no balance
// (s6-37), "Tu inversion" with a balance (s6-47), and the fund details sheet (s6-38).
export default function EarnPoolInfoScreen({ navigation, route }: Props) {
  const { pool } = route.params
  const { t } = useTranslation()
  const copm = useCOPm()
  const depositToken = useTokenInfo(pool.dataProps.depositTokenId)
  const dollarUsd = useDollarUsdBalance()
  const [fund] = useDollarFunds([pool])
  const detailsRef = useRef<BottomSheetModalRefType>(null)

  const hasBalance = new BigNumber(pool.balance).gt(0)

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: hasBalance ? t('earnFlow.holding.dollarsHeader') : t('earnFlow.intro.title'),
    })
  }, [navigation, hasBalance, t])

  const commonAnalyticsProps: EarnCommonProperties = {
    providerId: pool.appId,
    poolId: pool.positionId,
    networkId: pool.networkId,
    depositTokenId: pool.dataProps.depositTokenId,
  }

  const rate = getTotalYieldRate(pool).toNumber()
  const rateText =
    Number.isFinite(rate) && rate > 0
      ? t('earnFlow.poolCard.percentageEa', { percentage: formatRate(rate) })
      : '--'

  const offered = isPoolOffered(pool)
  const hasDepositToken = !!depositToken?.balance?.gt(0)
  const canSwapDeposit =
    getFeatureGate(StatsigFeatureGates.SHOW_SWAP_AND_DEPOSIT) &&
    pool.availableShortcutIds.includes('swap-deposit') &&
    dollarUsd.gt(0)

  const startDeposit = (step: { current: number; total: number }) => {
    AppAnalytics.track(EarnEvents.earn_pool_info_tap_deposit, {
      ...commonAnalyticsProps,
      hasDepositToken,
      hasTokensOnSameNetwork: dollarUsd.gt(0),
      hasTokensOnOtherNetworks: false,
    })
    if (hasDepositToken) {
      navigate(Screens.EarnEnterAmount, { pool, mode: 'deposit', step })
    } else if (canSwapDeposit) {
      navigate(Screens.EarnEnterAmount, { pool, mode: 'swap-deposit', step })
    } else {
      navigate(Screens.EarnBeforeDeposit, { pool })
    }
  }

  const onPressWithdraw = () => {
    AppAnalytics.track(EarnEvents.earn_pool_info_tap_withdraw, {
      poolId: pool.positionId,
      providerId: pool.appId,
      poolAmount: pool.balance,
      networkId: pool.networkId,
      depositTokenId: pool.dataProps.depositTokenId,
    })
    navigate(Screens.EarnWithdrawChoose, { pool })
  }

  const openDetails = () => detailsRef.current?.snapToIndex(0)

  let body: React.ReactNode
  let footer: React.ReactNode
  if (hasBalance) {
    const balanceUsd = fund?.balanceUsd ?? new BigNumber(0)
    const earnedUsd = fund?.earnedUsd ?? null
    const cop = usdToCop(balanceUsd, copm)
    const rows: ReviewBoxRow[] = [
      {
        label: t('earnFlow.holding.haveHere'),
        value: usdBalanceLabel(balanceUsd),
        strong: true,
        sub: cop ? `≈ ${copBalanceLabel(cop)}` : undefined,
        testID: 'EarnPoolInfo/Total',
      },
    ]
    if (earnedUsd) {
      rows.push(
        {
          label: t('earnFlow.holding.invested'),
          value: usdBalanceLabel(BigNumber.max(balanceUsd.minus(earnedUsd), 0)),
          testID: 'EarnPoolInfo/Invested',
        },
        {
          label: t('earnFlow.holding.earned'),
          value: `+${usdLabel(earnedUsd)}`,
          valueColor: Colors.successDark,
          testID: 'EarnPoolInfo/Earned',
        }
      )
    }
    rows.push(
      {
        label: t('earnFlow.intro.rateLabel'),
        value: rateText,
        sub: t('earnFlow.review.changesDaily'),
        dividerBefore: true,
        testID: 'EarnPoolInfo/Rate',
      },
      { label: t('neeruVaults.positionCard.maturity'), value: t('earnFlow.holding.anytime') }
    )
    const canWithdraw = pool.availableShortcutIds.includes('withdraw')
    body = (
      <>
        <View>
          <Text style={styles.heading}>{t('earnFlow.review.dollarsFlexible')}</Text>
          <Text style={styles.subheading}>{t('earnFlow.holding.dollarsSubtitle')}</Text>
        </View>
        <ReviewBox rows={rows} testID="EarnPoolInfo/Holdings" />
        <TextButton onPress={openDetails} style={styles.textButton} testID="EarnPoolInfo/Details">
          {t('earnFlow.fund.moreDetails')}
        </TextButton>
      </>
    )
    footer = (
      <>
        {canWithdraw && (
          <Button
            text={t('earnFlow.holding.withdraw')}
            onPress={onPressWithdraw}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="WithdrawButton"
          />
        )}
        {offered && pool.availableShortcutIds.includes('deposit') && (
          <Button
            text={t('earnFlow.hub.investMore')}
            onPress={() => startDeposit({ current: 1, total: 2 })}
            type={canWithdraw ? BtnTypes.SECONDARY : BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="DepositButton"
          />
        )}
      </>
    )
  } else {
    const earned = estimateEarnings(EXAMPLE_AMOUNT_USD, rate, 365)
    body = (
      <View style={styles.section} testID="EarnPoolInfo/Intro">
        <StepProgress step={1} totalSteps={3} />
        <Text style={styles.heading}>{t('earnFlow.intro.questionDollars')}</Text>
        <View style={styles.rateBox}>
          <Text style={styles.rateLabel}>{t('earnFlow.intro.rateLabel')}</Text>
          <Text style={styles.rateValue} testID="EarnPoolInfo/Rate">
            {rateText}
          </Text>
          {earned && (
            <>
              <View style={styles.divider} />
              <Text style={styles.example} testID="EarnPoolInfo/Example">
                {t('earnFlow.intro.exampleDollars', {
                  amount: usdLabel(EXAMPLE_AMOUNT_USD),
                  total: usdLabel(earned.plus(EXAMPLE_AMOUNT_USD)),
                })}
              </Text>
            </>
          )}
        </View>
        <RulesSteps
          rules={[
            t('earnFlow.intro.dollars1'),
            t('earnFlow.intro.dollars2'),
            t('earnFlow.intro.dollars3'),
          ]}
        />
      </View>
    )
    footer = (
      <>
        {offered && (
          <Button
            text={t('earnFlow.intro.ctaDollars')}
            onPress={() => startDeposit({ current: 2, total: 3 })}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            disabled={!pool.availableShortcutIds.includes('deposit')}
            testID="DepositButton"
          />
        )}
        <Button
          text={t('earnFlow.fund.moreDetails')}
          onPress={openDetails}
          type={BtnTypes.TERTIARY}
          size={BtnSizes.FULL}
          testID="EarnPoolInfo/Details"
        />
      </>
    )
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>{body}</ScrollView>
      <StickyCtaBottom>{footer}</StickyCtaBottom>
      <FundDetailsSheet
        forwardedRef={detailsRef}
        pool={pool}
        commonAnalyticsProps={commonAnalyticsProps}
      />
    </View>
  )
}

function FundDetailsSheet({
  forwardedRef,
  pool,
  commonAnalyticsProps,
}: {
  forwardedRef: React.RefObject<BottomSheetModalRefType>
  pool: EarnPosition
  commonAnalyticsProps: EarnCommonProperties
}) {
  const { t } = useTranslation()
  const { tvl, safety, contractCreatedAt, dailyYieldRatePercentage, manageUrl } = pool.dataProps

  const safetyLabel = safety
    ? {
        low: t('earnFlow.fund.safetyLow'),
        medium: t('earnFlow.fund.safetyMedium'),
        high: t('earnFlow.fund.safetyHigh'),
      }[safety.level]
    : null

  return (
    <BottomSheet
      forwardedRef={forwardedRef}
      title={t('earnFlow.fund.moreDetails')}
      titleStyle={styles.sheetTitle}
      testId="EarnPoolInfo/DetailsSheet"
    >
      <View style={styles.section}>
        <View style={styles.sheetBox}>
          {!!tvl && (
            <LabelValueRow
              label={t('earnFlow.fund.total')}
              value={usdLabel(new BigNumber(tvl).integerValue())}
              testID="EarnPoolInfo/DetailsSheet/Tvl"
            />
          )}
          {!!tvl && <Text style={styles.rowSub}>{t('earnFlow.fund.totalSub')}</Text>}
          {!!safetyLabel && (
            <LabelValueRow
              label={t('earnFlow.fund.safety')}
              value={safetyLabel}
              testID="EarnPoolInfo/DetailsSheet/Safety"
            />
          )}
          {!!safetyLabel && <Text style={styles.rowSub}>{t('earnFlow.fund.safetySub')}</Text>}
          {!!contractCreatedAt && (
            <LabelValueRow
              label={t('earnFlow.fund.age')}
              value={formattedDuration(
                intervalToDuration({ start: new Date(contractCreatedAt), end: new Date() })
              )}
              testID="EarnPoolInfo/DetailsSheet/Age"
            />
          )}
          {!!dailyYieldRatePercentage && dailyYieldRatePercentage > 0 && (
            <LabelValueRow
              label={t('earnFlow.fund.dailyYield')}
              value={t('earnFlow.poolInfoScreen.ratePercent', {
                rate: new BigNumber(dailyYieldRatePercentage).toFormat(4),
              })}
              testID="EarnPoolInfo/DetailsSheet/DailyYield"
            />
          )}
        </View>
        {!!manageUrl && (
          <Touchable
            borderRadius={8}
            onPress={() => {
              AppAnalytics.track(EarnEvents.earn_pool_info_view_pool, commonAnalyticsProps)
              navigateToURI(manageUrl)
            }}
            testID="EarnPoolInfo/DetailsSheet/ViewSite"
          >
            <View style={styles.siteLink}>
              <Text style={styles.siteLinkText}>{t('earnFlow.fund.viewSite')}</Text>
              <OpenLinkIcon color={Colors.black} size={16} />
            </View>
          </Touchable>
        )}
        <Button
          text={t('earnFlow.poolInfoScreen.infoBottomSheet.gotIt')}
          onPress={() => forwardedRef.current?.close()}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          testID="EarnPoolInfo/DetailsSheet/GotIt"
        />
      </View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.white },
  content: { padding: Spacing.Regular16, gap: Spacing.Thick24, flexGrow: 1 },
  section: { gap: Spacing.Thick24 },
  heading: { ...typeScale.titleSmall, color: Colors.black },
  subheading: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  rateBox: {
    backgroundColor: Colors.gray1,
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  rateLabel: { ...typeScale.bodySmall, color: Colors.gray4 },
  rateValue: { ...typeScale.titleMedium, color: Colors.primary },
  divider: { height: 1, backgroundColor: Colors.gray2, marginVertical: Spacing.Smallest8 },
  example: { ...typeScale.bodySmall, color: Colors.black },
  textButton: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  sheetTitle: { ...typeScale.labelSemiBoldMedium, color: Colors.black },
  sheetBox: {
    backgroundColor: Colors.gray1,
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  rowSub: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: -Spacing.Tiny4 },
  siteLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Tiny4,
    minHeight: 44,
  },
  siteLinkText: { ...typeScale.labelSemiBoldSmall, color: Colors.black },
})
