import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { emptyHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { Spacing } from 'src/styles/styles'

export function SanctionedCountryErrorScreen() {
  const { t } = useTranslation()

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <StateCard
          variant="error"
          title={t('sanctionedV5.title')}
          subtitle={t('sanctionedV5.body')}
        />
      </ScrollView>
      <StickyCtaBottom>
        <Button
          text={t('help')}
          onPress={() => navigate(Screens.SupportContact)}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          testID="SanctionedCountry/Help"
        />
      </StickyCtaBottom>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Regular16,
  },
})

SanctionedCountryErrorScreen.navigationOptions = {
  ...emptyHeader,
  gestureEnabled: false,
  headerLeft: () => null,
}

export default SanctionedCountryErrorScreen
