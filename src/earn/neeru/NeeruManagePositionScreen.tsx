import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import ReviewBox, { ReviewBoxRow } from 'src/earn/components/ReviewBox'
import {
  FLEXIBLE_CATEGORY,
  daysUntil,
  formatRate,
  positionValue,
  termLabel,
  termRateEa,
} from 'src/earn/investments'
import { neeruCatalogueCategoryByIdSelector } from 'src/earn/neeru/configSelectors'
import { neeruPositionsSelector } from 'src/earn/neeru/selectors'
import i18n from 'src/i18n'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { formatDayMonthYear } from 'src/utils/time'

type Props = NativeStackScreenProps<StackParamList, Screens.NeeruManagePosition>

// Fixed terms open a free-withdrawal window of this many days once the term ends.
const FREE_WINDOW_DAYS = 7

// "Tu inversion": one Pesos position with its value and what happens next.
// The withdraw itself is reviewed on NeeruWithdrawReview.
export default function NeeruManagePositionScreen({ route }: Props) {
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

  const isFlexible = position.category === FLEXIBLE_CATEGORY
  const nowSeconds = Math.floor(Date.now() / 1000)
  const isEarly = !isFlexible && position.currentPayoutIfClosed.isEarly
  const matured = !isFlexible && !isEarly && position.endTs <= nowSeconds
  const termName = termLabel(t, position.category, pool)
  const rate = termRateEa(catalogueCategory, pool)
  const rateValue = rate !== null ? t('earnFlow.review.rateEa', { rate: formatRate(rate) }) : '--'

  const title = isFlexible
    ? t('earnFlow.holding.positionTitleFlex')
    : t('earnFlow.holding.positionTitleTerm', { term: termName })
  const dateLine = matured
    ? t('earnFlow.holding.maturedOn', {
        date: formatDayMonthYear(position.endTs * 1000, i18n),
      })
    : t('earnFlow.holding.openedOn', {
        date: formatDayMonthYear(position.startTs * 1000, i18n),
      })

  const rows: ReviewBoxRow[] = [
    {
      label: t('earnFlow.holding.haveHere'),
      value: copLabel(positionValue(position)),
      strong: true,
      testID: 'NeeruManagePosition/HaveHere',
    },
    {
      label: t('earnFlow.holding.invested'),
      value: copLabel(new BigNumber(position.amount || 0)),
      testID: 'NeeruManagePosition/Invested',
    },
    {
      label: t('earnFlow.holding.earned'),
      value: copLabel(new BigNumber(position.accruedInterest || 0)),
      valueColor: Colors.successDark,
      testID: 'NeeruManagePosition/Earned',
    },
  ]
  if (isFlexible) {
    rows.push(
      {
        label: t('earnFlow.holding.available'),
        value: t('earnFlow.holding.anytime'),
        sub: t('earnFlow.holding.noCost'),
        dividerBefore: true,
        testID: 'NeeruManagePosition/Available',
      },
      {
        label: t('earnFlow.holding.estimatedReturn'),
        value: rateValue,
        testID: 'NeeruManagePosition/Rate',
      }
    )
  } else {
    const startsIn = daysUntil(position.endTs, nowSeconds)
    rows.push(
      {
        label: t('earnFlow.review.freeWithdraw'),
        value: t('earnFlow.review.freeWithdrawValue', {
          days: FREE_WINDOW_DAYS,
          date: formatDayMonthYear(position.endTs * 1000, i18n),
        }),
        sub: isEarly ? t('earnFlow.holding.startsIn', { count: startsIn }) : undefined,
        dividerBefore: true,
        testID: 'NeeruManagePosition/FreeWindow',
      },
      {
        label: t('earnFlow.review.ifNotWithdrawn'),
        value: t('earnFlow.review.renews', { term: termName }),
        sub: matured ? t('earnFlow.holding.withEarnings') : undefined,
        testID: 'NeeruManagePosition/Renews',
      }
    )
    if (!matured) {
      rows.push({
        label: t('earnFlow.holding.estimatedReturn'),
        value: rateValue,
        testID: 'NeeruManagePosition/Rate',
      })
    }
  }

  const investMore = () =>
    navigate(Screens.EarnEnterAmount, {
      pool,
      mode: 'deposit',
      step: { current: 1, total: 2 },
    })
  const withdraw = () => navigate(Screens.NeeruWithdrawReview, { position, pool })

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Thick24 }}
        left={<BackButton />}
        title={termName}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle} testID="NeeruManagePosition/DateLine">
          {dateLine}
        </Text>
        <ReviewBox rows={rows} testID="NeeruManagePosition/Box" />
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          {isEarly ? (
            <>
              <Button
                text={t('earnFlow.hub.investMore')}
                onPress={investMore}
                size={BtnSizes.FULL}
                testID="NeeruManagePosition/InvestMore"
              />
              <Button
                text={t('earnFlow.holding.withdrawEarly')}
                onPress={withdraw}
                type={BtnTypes.SECONDARY}
                size={BtnSizes.FULL}
                style={styles.secondButton}
                testID="NeeruManagePosition/Withdraw"
              />
            </>
          ) : (
            <>
              <Button
                text={t('earnFlow.holding.withdraw')}
                onPress={withdraw}
                size={BtnSizes.FULL}
                testID="NeeruManagePosition/Withdraw"
              />
              <Button
                text={t('earnFlow.hub.investMore')}
                onPress={investMore}
                type={BtnTypes.SECONDARY}
                size={BtnSizes.FULL}
                style={styles.secondButton}
                testID="NeeruManagePosition/InvestMore"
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
    paddingHorizontal: Spacing.Thick24,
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
    marginTop: -Spacing.Smallest8,
  },
  secondButton: {
    marginTop: Spacing.Smallest8,
  },
})
