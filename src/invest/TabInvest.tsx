import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { GoldEvents } from 'src/analytics/Events'
import EmptyState from 'src/components/EmptyState'
import MoneyTile from 'src/components/MoneyTile'
import GoldIconSelector from 'src/gold/GoldIconSelector'
import { hasSeenGoldInfoSelector } from 'src/gold/selectors'
import { fetchGoldPrice } from 'src/gold/slice'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { SUPPORTED_INVESTMENT_APP_IDS, useMoneyBuckets } from 'src/home/useMoneyBuckets'
import { useMoneyFormat } from 'src/home/useMoneyFormat'
import Grow from 'src/icons/tab-home/Grow'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { positionsStatusSelector, positionsWithBalanceSelector } from 'src/positions/selectors'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { Layout } from 'src/styles/layout'
import { Spacing } from 'src/styles/styles'

function TabInvest() {
  const { t } = useTranslation()
  const buckets = useMoneyBuckets()
  const money = useMoneyFormat()
  const dispatch = useDispatch()
  const hasSeenGoldInfo = useSelector(hasSeenGoldInfoSelector)

  useEffect(() => {
    dispatch(fetchGoldPrice())
  }, [dispatch])

  const canBuyGold = useFeatureGate(StatsigFeatureGates.SHOW_GOLD)
  const showDollarFunds = useFeatureGate(StatsigFeatureGates.SHOW_DOLLAR_FUNDS)
  const showPesosTerms = useFeatureGate(StatsigFeatureGates.SHOW_NEERU_VAULTS)
  const investmentsSubtitle =
    showPesosTerms && showDollarFunds
      ? 'tabInvest.investments.subtitle'
      : showPesosTerms
        ? 'tabInvest.investments.subtitlePesosOnly'
        : showDollarFunds
          ? 'tabInvest.investments.subtitleDollarsOnly'
          : 'tabInvest.investments.subtitleNone'

  // Real amounts, all loaded without error: a value of 0 in Pesos can also mean loading or no rate.
  const { balance: goldBalance, loading: goldLoading, error: goldError } = useXaut0Balance()
  const positionsStatus = useSelector(positionsStatusSelector)
  const heldInvestments = useSelector(positionsWithBalanceSelector).filter((p) =>
    SUPPORTED_INVESTMENT_APP_IDS.has(p.appId)
  )
  const nothingYet =
    buckets.loaded &&
    !goldLoading &&
    !goldError &&
    goldBalance.isZero() &&
    positionsStatus === 'success' &&
    heldInvestments.length === 0

  const openGold = () => {
    AppAnalytics.track(GoldEvents.gold_entrypoint_press)
    // Same rule as the old Inicio card: the intro only until the user has gold or has seen it.
    // The intro invites to buy, so it is skipped while buying is off.
    navigate(
      buckets.goldLocal.gt(0) || hasSeenGoldInfo || !canBuyGold
        ? Screens.GoldHome
        : Screens.GoldInfoScreen
    )
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} testID="TabInvest">
      <View style={styles.tiles}>
        <MoneyTile
          full
          kind="gold"
          label={t('tabInvest.gold.label')}
          value={buckets.goldPriceMissing ? '--' : money.local(buckets.goldLocal)}
          subtitle={
            buckets.goldPriceOld
              ? t('goldFlow.stalePriceBadge')
              : t(canBuyGold ? 'tabInvest.gold.subtitle' : 'tabInvest.gold.subtitleSellOnly')
          }
          icon={<GoldIconSelector size={32} />}
          onPress={openGold}
          testID="TabInvest/Gold"
        />
        <MoneyTile
          full
          kind="investments"
          label={t('tabInvest.investments.label')}
          value={money.local(buckets.investedLocal)}
          subtitle={t(investmentsSubtitle)}
          icon={
            <View style={styles.growIcon}>
              <Grow />
            </View>
          }
          onPress={() => navigate(Screens.EarnHome)}
          testID="TabInvest/Investments"
        />
      </View>
      {nothingYet && (
        <EmptyState
          icon={<Grow size={32} color={Colors.primary} />}
          title={t('tabInvest.empty.title')}
          body={t('tabInvest.empty.body')}
          testID="TabInvest/Empty"
        />
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    padding: Layout.screenMargin,
    gap: Spacing.Small12,
  },
  tiles: {
    gap: Spacing.Small12,
    marginTop: Spacing.Tiny4,
  },
  growIcon: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    padding: 4,
  },
})

export default TabInvest
