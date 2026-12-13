import { useFocusEffect } from '@react-navigation/native'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { ReactNode, useCallback, useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import Touchable from 'src/components/Touchable'
import { BeforeDepositActionName } from 'src/earn/types'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import SwapAndDeposit from 'src/icons/actions/SwapAndDeposit'
import SwapArrows from 'src/icons/actions/SwapArrows'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import QuickActionsAdd from 'src/icons/quick-actions/Add'
import QuickActionsReceive from 'src/icons/quick-actions/Receive'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm, useDollarUsdBalance } from 'src/tokens/hooks'

type Props = NativeStackScreenProps<StackParamList, Screens.EarnBeforeDeposit>

function OptionRow({
  icon,
  title,
  subtitle,
  onPress,
  testID,
}: {
  icon: ReactNode
  title: string
  subtitle: string
  onPress: () => void
  testID: string
}) {
  return (
    <Touchable onPress={onPress} testID={testID} accessibilityLabel={`${title}, ${subtitle}`}>
      <View style={styles.row}>
        <View style={styles.rowIcon}>{icon}</View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>{title}</Text>
          <Text style={styles.rowSubtitle}>{subtitle}</Text>
        </View>
        <ForwardChevron color={Colors.gray4} />
      </View>
    </Touchable>
  )
}

// Invertir, no Pesos yet (redesign v5 s6-11): ways to get Pesos for this term. The screen
// stays under Cambiar / Recargar / Recibir; once Pesos arrive it moves on to the amount.
export default function EarnBeforeDepositScreen({ navigation, route }: Props) {
  const { pool } = route.params
  const { t } = useTranslation()
  const copm = useCOPm()
  const dollarUsd = useDollarUsdBalance()
  const hasPesos = !!copm?.balance?.gt(0)

  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: t('earnFlow.intro.title') })
  }, [navigation, t])

  useFocusEffect(
    useCallback(() => {
      if (hasPesos) {
        navigation.replace(Screens.EarnEnterAmount, {
          pool,
          mode: 'deposit',
          step: { current: 2, total: 3 },
        })
      }
    }, [hasPesos, navigation, pool])
  )

  const track = (action: BeforeDepositActionName) =>
    AppAnalytics.track(EarnEvents.earn_before_deposit_action_press, {
      action,
      symbol: copm?.symbol ?? '',
      address: copm?.address ?? null,
      balanceUsd: 0,
      tokenId: pool.dataProps.depositTokenId,
      networkId: pool.networkId,
      poolId: pool.positionId,
      providerId: pool.appId,
      depositTokenId: pool.dataProps.depositTokenId,
    })

  const hasDollars = dollarUsd.gt(0)
  const canSwapDeposit =
    getFeatureGate(StatsigFeatureGates.SHOW_SWAP_AND_DEPOSIT) &&
    pool.availableShortcutIds.includes('swap-deposit') &&
    hasDollars

  return (
    <ScrollView contentContainerStyle={styles.content} testID="EarnBeforeDeposit">
      <View>
        <Text style={styles.heading}>{t('earnFlow.noBalance.title')}</Text>
        <Text style={styles.subheading}>
          {t('earnFlow.noBalance.subtitle', { amount: copLabel(copm?.balance ?? 0) })}
        </Text>
      </View>
      <View>
        {canSwapDeposit && (
          <OptionRow
            icon={<SwapAndDeposit color={Colors.primary} />}
            title={t('earnFlow.noBalance.swapDeposit')}
            subtitle={t('earnFlow.noBalance.swapDepositSub')}
            onPress={() => {
              track('SwapAndDeposit')
              navigate(Screens.EarnEnterAmount, {
                pool,
                mode: 'swap-deposit',
                step: { current: 2, total: 3 },
              })
            }}
            testID="EarnBeforeDeposit/SwapAndDeposit"
          />
        )}
        <OptionRow
          icon={<SwapArrows color={Colors.primary} />}
          title={t('homeActions.swap')}
          subtitle={t('earnFlow.noBalance.swapSub', { amount: usdLabel(dollarUsd) })}
          onPress={() => {
            track('Swap')
            navigate(Screens.SwapScreenWithBack, { toTokenId: pool.dataProps.depositTokenId })
          }}
          testID="EarnBeforeDeposit/Swap"
        />
        <OptionRow
          icon={<QuickActionsAdd color={Colors.primary} />}
          title={t('rampProviders.onramp.title')}
          subtitle={t('earnFlow.noBalance.rechargeSub')}
          onPress={() => {
            track('Add')
            navigateToDeposit()
          }}
          testID="EarnBeforeDeposit/Add"
        />
        <OptionRow
          icon={<QuickActionsReceive color={Colors.primary} />}
          title={t('homeActions.receive')}
          subtitle={t('earnFlow.noBalance.receiveSub')}
          onPress={() => {
            track('Transfer')
            navigate(Screens.QRNavigator, { screen: Screens.QRCode })
          }}
          testID="EarnBeforeDeposit/Transfer"
        />
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: Spacing.Regular16, gap: Spacing.Thick24, backgroundColor: Colors.white },
  heading: { ...typeScale.titleSmall, color: Colors.black },
  subheading: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Regular16,
    minHeight: 64,
    paddingVertical: Spacing.Smallest8,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  rowIcon: { width: 24, alignItems: 'center' },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { ...typeScale.labelMedium, color: Colors.black },
  rowSubtitle: { ...typeScale.bodySmall, color: Colors.gray4 },
})
