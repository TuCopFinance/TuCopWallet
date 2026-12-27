import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarthquakeDonationEvents } from 'src/analytics/Events'
import { copLabel } from 'src/bridgeramp/display'
import BackButton from 'src/components/BackButton'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StepProgress from 'src/components/StepProgress'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import CustomHeader from 'src/components/header/CustomHeader'
import DonationLinks from 'src/donation/earthquake/DonationLinks'
import { matchFor, useDonationConfig } from 'src/donation/earthquake/useDonationPrepare'
import RulesSteps from 'src/earn/components/RulesSteps'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

type Props = NativeStackScreenProps<StackParamList, Screens.EarthquakeDonationIntro>

const MATCH_BASE = 100

// Donar 1 de 3 (redesign v5 s7-18): the campaign, from the Inicio card.
export default function EarthquakeDonationIntroScreen({ navigation }: Props) {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const config = useDonationConfig()

  useEffect(() => {
    AppAnalytics.track(EarthquakeDonationEvents.earthquake_donation_sheet_impression)
  }, [])

  const onNotNow = () => {
    AppAnalytics.track(EarthquakeDonationEvents.earthquake_donation_sheet_dismiss, {
      variant: 'cta_later',
    })
    navigation.goBack()
  }

  const rules = [
    t('earthquakeDonation.intro.step1'),
    t('earthquakeDonation.matchHighlight', {
      base: copLabel(MATCH_BASE),
      match: copLabel(matchFor(new BigNumber(MATCH_BASE), config.matchPercentage)),
    }),
    t('earthquakeDonation.intro.step3'),
  ]

  return (
    <Screen padding={0}>
      <CustomHeader
        style={{ paddingHorizontal: Spacing.Regular16 }}
        left={<BackButton />}
        title={t('earthquakeDonation.intro.header')}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <StepProgress step={1} totalSteps={3} testID="EarthquakeDonationIntro/StepProgress" />
        <View style={styles.heading}>
          <Text style={styles.title}>{t('earthquakeDonation.intro.question')}</Text>
          <Text style={styles.subtitle}>{t('earthquakeDonation.intro.sub')}</Text>
        </View>
        <RulesSteps rules={rules} testID="EarthquakeDonationIntro/Rules" />
        <DonationLinks config={config} withFund testID="EarthquakeDonationIntro/Links" />
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom }}>
        <StickyCtaBottom>
          <Button
            text={t('earthquakeDonation.donateCta')}
            onPress={() => navigate(Screens.EarthquakeDonationAmount)}
            size={BtnSizes.FULL}
            testID="EarthquakeDonationIntro/Donate"
          />
          <Button
            text={t('earthquakeDonation.notNow')}
            onPress={onNotNow}
            type={BtnTypes.TERTIARY}
            size={BtnSizes.FULL}
            style={styles.secondButton}
            testID="EarthquakeDonationIntro/NotNow"
          />
        </StickyCtaBottom>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { padding: Spacing.Regular16, gap: Spacing.Thick24 },
  heading: { gap: Spacing.Smallest8 },
  title: { ...typeScale.titleSmall, color: Colors.black },
  subtitle: { ...typeScale.bodySmall, color: Colors.gray4 },
  secondButton: { marginTop: Spacing.Smallest8 },
})
