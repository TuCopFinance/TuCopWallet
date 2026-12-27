import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import TextButton from 'src/components/TextButton'
import { InvestmentProvider } from 'src/earn/providers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { Spacing } from 'src/styles/styles'

export default function ProviderLinks({
  provider,
  testID = 'ProviderLinks',
}: {
  provider: InvestmentProvider
  testID?: string
}) {
  const { t } = useTranslation()
  const { termsUrl, risksUrl } = provider
  if (!termsUrl && !risksUrl) return null
  return (
    <View style={styles.row} testID={testID}>
      {!!termsUrl && (
        <TextButton
          onPress={() => navigate(Screens.WebViewScreen, { uri: termsUrl })}
          style={styles.link}
          testID={`${testID}/Terms`}
        >
          {t('earnFlow.intro.termsLink')}
        </TextButton>
      )}
      {!!risksUrl && (
        <TextButton
          onPress={() => navigate(Screens.WebViewScreen, { uri: risksUrl })}
          style={styles.link}
          testID={`${testID}/Risks`}
        >
          {t('earnFlow.intro.risksLink')}
        </TextButton>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: Spacing.Thick24,
  },
  link: {
    minHeight: 44,
    textAlignVertical: 'center',
    lineHeight: 44,
  },
})
