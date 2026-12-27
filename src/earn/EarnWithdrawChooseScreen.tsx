import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useLayoutEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import { usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import { rewardsUsd } from 'src/earn/investments'
import ChooserRow from 'src/fiatExchanges/ChooserRow'
import { useDollarFunds } from 'src/earn/useInvestments'
import Trophy from 'src/icons/features/Trophy'
import Exit from 'src/icons/navigation/Exit'
import QuickActionsWithdraw from 'src/icons/quick-actions/Withdraw'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { positionsWithBalanceSelector } from 'src/positions/selectors'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

type Props = NativeStackScreenProps<StackParamList, Screens.EarnWithdrawChoose>

type WithdrawType = 'withdraw' | 'claim-rewards' | 'exit'

// Retirar de Dolares Flexible (redesign v5 s6-48): a part, only the earnings, or all.
export default function EarnWithdrawChooseScreen({ navigation, route }: Props) {
  const { pool } = route.params
  const { t } = useTranslation()
  const [fund] = useDollarFunds([pool])
  const allPositionsWithBalance = useSelector(positionsWithBalanceSelector)

  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: t('earnFlow.withdrawStep.title') })
  }, [navigation, t])

  const earningsUsd = useMemo(
    () => rewardsUsd(allPositionsWithBalance, pool),
    [allPositionsWithBalance, pool]
  )
  const canClaim = allPositionsWithBalance.some((position) =>
    pool.dataProps.rewardsPositionIds?.includes(position.positionId)
  )
  const totalLabel = usdBalanceLabel(fund?.balanceUsd ?? 0)

  const track = (type: WithdrawType) =>
    AppAnalytics.track(EarnEvents.earn_select_withdraw_type, {
      type,
      providerId: pool.appId,
      poolId: pool.positionId,
      networkId: pool.networkId,
      depositTokenId: pool.dataProps.depositTokenId,
    })

  return (
    <ScrollView contentContainerStyle={styles.content} testID="EarnWithdrawChoose">
      <View>
        <Text style={styles.heading}>{t('earnFlow.withdrawStep.whatQuestion')}</Text>
        <Text style={styles.subheading}>
          {t('earnFlow.withdrawStep.whatSub', { amount: totalLabel })}
        </Text>
      </View>
      <View style={styles.options}>
        <ChooserRow
          icon={<QuickActionsWithdraw color={Colors.primary} />}
          headline={t('earnFlow.withdrawStep.part')}
          body={t('earnFlow.withdrawStep.partSub')}
          onPress={() => {
            track('withdraw')
            navigate(Screens.EarnEnterAmount, {
              pool,
              mode: 'withdraw',
              step: { current: 2, total: 3 },
            })
          }}
          testID="EarnWithdrawChoose/Part"
        />
        {canClaim && earningsUsd.gt(0) && (
          <ChooserRow
            icon={<Trophy color={Colors.primary} />}
            headline={t('earnFlow.withdrawStep.earnings')}
            body={t('earnFlow.withdrawStep.earningsSub', { amount: usdLabel(earningsUsd) })}
            onPress={() => {
              track('claim-rewards')
              navigate(Screens.EarnConfirmationScreen, {
                pool,
                mode: 'claim-rewards',
                useMax: true,
              })
            }}
            testID="EarnWithdrawChoose/Earnings"
          />
        )}
        <ChooserRow
          icon={<Exit color={Colors.primary} />}
          headline={t('earnFlow.withdrawStep.all')}
          body={t('earnFlow.withdrawStep.allSub', { amount: totalLabel })}
          onPress={() => {
            track('exit')
            navigate(Screens.EarnConfirmationScreen, { pool, mode: 'exit', useMax: true })
          }}
          testID="EarnWithdrawChoose/All"
        />
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: Spacing.Regular16, gap: Spacing.Thick24, backgroundColor: Colors.white },
  heading: { ...typeScale.titleSmall, color: Colors.black },
  options: { gap: Spacing.Small12 },
  subheading: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
})
