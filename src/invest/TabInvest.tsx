import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import MoneyTile from 'src/components/MoneyTile'
import GoldIconSelector from 'src/gold/GoldIconSelector'
import { useMoneyBuckets } from 'src/home/useMoneyBuckets'
import { useMoneyFormat } from 'src/home/useMoneyFormat'
import Grow from 'src/icons/tab-home/Grow'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'
import { Spacing } from 'src/styles/styles'

function TabInvest() {
  const { t } = useTranslation()
  const buckets = useMoneyBuckets()
  const money = useMoneyFormat()

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} testID="TabInvest">
      <Text style={styles.title} accessibilityRole="header">
        {t('tabInvest.title')}
      </Text>
      <Text style={styles.subtitle}>{t('tabInvest.subtitle')}</Text>
      <View style={styles.tiles}>
        <MoneyTile
          full
          kind="gold"
          label={t('tabInvest.gold.label')}
          value={money.local(buckets.goldLocal)}
          subtitle={t('tabInvest.gold.subtitle')}
          icon={<GoldIconSelector size={32} />}
          onPress={() => navigate(Screens.GoldHome)}
          testID="TabInvest/Gold"
        />
        <MoneyTile
          full
          kind="investments"
          label={t('tabInvest.investments.label')}
          value={money.local(buckets.investedLocal)}
          subtitle={t('tabInvest.investments.subtitle')}
          icon={
            <View style={styles.growIcon}>
              <Grow />
            </View>
          }
          onPress={() => navigate(Screens.EarnHome)}
          testID="TabInvest/Investments"
        />
      </View>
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
  title: {
    ...typeScale.titleLarge,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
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
