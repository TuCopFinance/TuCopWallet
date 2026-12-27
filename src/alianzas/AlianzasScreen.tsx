import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TabHomeEvents } from 'src/analytics/Events'
import BackButton from 'src/components/BackButton'
import EmptyState from 'src/components/EmptyState'
import CustomHeader from 'src/components/header/CustomHeader'
import OptionRow from 'src/components/OptionRow'
import TextButton from 'src/components/TextButton'
import Touchable from 'src/components/Touchable'
import { useSubsidyCardStatus } from 'src/home/useSubsidyCardStatus'
import Partners from 'src/icons/Partners'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'
import { Spacing } from 'src/styles/styles'

type Props = NativeStackScreenProps<StackParamList, Screens.Alianzas>

export default function AlianzasScreen(_props: Props) {
  const { t } = useTranslation()
  const { status, updating, retry } = useSubsidyCardStatus()
  const subsidyEnabled = useFeatureGate(StatsigFeatureGates.SHOW_SUBSIDY)
  const donationEnabled = useFeatureGate(StatsigFeatureGates.SHOW_EARTHQUAKE_DONATION_2026_08)

  function onPressSubsidy() {
    AppAnalytics.track(TabHomeEvents.refi_medellin_ubi_pressed)
    navigate(Screens.ReFiColombiaSubsidies)
  }

  const claimed = status === 'claimed'
  const subsidyTitle = claimed
    ? t('tabHome.reFiColombiaSubsidies.claimedTitle')
    : t('tabHome.reFiColombiaSubsidies.button')
  const subsidySubtitle = claimed
    ? updating
      ? t('tabHome.reFiColombiaSubsidies.updating')
      : t('tabHome.reFiColombiaSubsidies.claimedSubtitle')
    : status === 'error'
      ? t('tabHome.reFiColombiaSubsidies.statusError')
      : t('tabHome.reFiColombiaSubsidies.subtitle')

  const logo = <Image source={require('src/home/refi-colombia-logo.webp')} style={styles.logo} />

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']} testID="AlianzasScreen">
      <CustomHeader
        style={styles.header}
        left={<BackButton />}
        title={t('alianzas.screen.title')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>{t('alianzas.screen.intro')}</Text>

        {subsidyEnabled && (
          <View>
            <OptionRow
              variant="card"
              icon={logo}
              title={subsidyTitle}
              subtitle={subsidySubtitle}
              onPress={onPressSubsidy}
              chevron={status !== 'claimable'}
              right={
                status === 'claimable' ? (
                  <Touchable
                    onPress={onPressSubsidy}
                    style={styles.claimButton}
                    borderRadius={20}
                    testID="Alianzas/Subsidy/Claim"
                    accessibilityRole="button"
                  >
                    <Text style={styles.claimText}>{t('alianzas.screen.claim')}</Text>
                  </Touchable>
                ) : undefined
              }
              testID="Alianzas/Subsidy"
            />
            {status === 'error' && (
              <TextButton onPress={retry} style={styles.retry} testID="Alianzas/Subsidy/Retry">
                {t('tabHome.reFiColombiaSubsidies.retry')}
              </TextButton>
            )}
          </View>
        )}

        {donationEnabled && (
          <OptionRow
            variant="card"
            icon={logo}
            title={t('tabHome.earthquakeDonation.button')}
            subtitle={t('tabHome.earthquakeDonation.subtitle')}
            onPress={() => navigate(Screens.EarthquakeDonationIntro)}
            testID="Alianzas/Donation"
          />
        )}

        {!subsidyEnabled && !donationEnabled && (
          <EmptyState
            icon={<Partners size={32} />}
            title={t('alianzas.screen.emptyTitle')}
            body={t('alianzas.screen.emptyBody')}
            testID="Alianzas/Empty"
          />
        )}

        {(subsidyEnabled || donationEnabled) && (
          <Text style={styles.more}>{t('alianzas.screen.more')}</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  header: {
    paddingHorizontal: Layout.screenMargin,
  },
  content: {
    paddingHorizontal: Layout.screenMargin,
    paddingTop: Spacing.Smallest8,
    paddingBottom: Layout.sectionGap,
    gap: Spacing.Small12,
  },
  intro: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginBottom: Spacing.Smallest8,
  },
  logo: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  claimButton: {
    minHeight: 44,
    paddingHorizontal: Spacing.Regular16,
    justifyContent: 'center',
    backgroundColor: Colors.primary,
  },
  claimText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.white,
  },
  retry: {
    ...typeScale.labelMedium,
    color: Colors.primary,
    alignSelf: 'flex-end',
    paddingVertical: Spacing.Small12,
  },
  more: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginTop: Spacing.Regular16,
  },
})
