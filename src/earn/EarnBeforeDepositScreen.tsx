import { useFocusEffect } from '@react-navigation/native'
import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useCallback, useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import { copBalanceLabel, usdBalanceLabel } from 'src/bridgeramp/display'
import OptionRow from 'src/earn/components/OptionRow'
import { BeforeDepositActionName } from 'src/earn/types'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import SwapAndDeposit from 'src/icons/actions/SwapAndDeposit'
import SwapArrows from 'src/icons/actions/SwapArrows'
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
import { isPesosTermPool } from 'src/earn/investments'
import { useCOPm, useDollarUsdBalance, useTokenInfo } from 'src/tokens/hooks'

type Props = NativeStackScreenProps<StackParamList, Screens.EarnBeforeDeposit>

// Invertir, no Pesos yet (redesign v5 s6-11): ways to get Pesos for this term. The screen
// stays under Cambiar / Recargar / Recibir; once Pesos arrive it moves on to the amount.
// For the Dollars fund the same screen asks for Dollars (the deposit token) instead.
export default function EarnBeforeDepositScreen({ navigation, route }: Props) {
  const { pool } = route.params
  const { t } = useTranslation()
  const copm = useCOPm()
  const dollarUsd = useDollarUsdBalance()
  const isPesosPool = isPesosTermPool(pool)
  const depositToken = useTokenInfo(pool.dataProps.depositTokenId)
  const hasPesos = isPesosPool ? !!copm?.balance?.gt(0) : !!depositToken?.balance?.gt(0)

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
    isPesosPool &&
    getFeatureGate(StatsigFeatureGates.SHOW_SWAP_AND_DEPOSIT) &&
    pool.availableShortcutIds.includes('swap-deposit') &&
    hasDollars

  return (
    <ScrollView contentContainerStyle={styles.content} testID="EarnBeforeDeposit">
      <View>
        <Text style={styles.heading}>
          {isPesosPool ? t('earnFlow.noBalance.title') : t('earnFlow.noBalance.titleDollars')}
        </Text>
        <Text style={styles.subheading}>
          {isPesosPool
            ? t('earnFlow.noBalance.subtitle', { amount: copBalanceLabel(copm?.balance ?? 0) })
            : t('earnFlow.noBalance.subtitleDollars', { amount: usdBalanceLabel(dollarUsd) })}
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
        {getFeatureGate(StatsigFeatureGates.SHOW_SWAP) && (
          <OptionRow
            icon={<SwapArrows color={Colors.primary} />}
            title={t('homeActions.swap')}
            subtitle={
              isPesosPool
                ? t('earnFlow.noBalance.swapSub', { amount: usdBalanceLabel(dollarUsd) })
                : t('earnFlow.noBalance.swapSubDollars')
            }
            onPress={() => {
              track('Swap')
              navigate(Screens.SwapScreenWithBack, { toTokenId: pool.dataProps.depositTokenId })
            }}
            testID="EarnBeforeDeposit/Swap"
          />
        )}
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
})
