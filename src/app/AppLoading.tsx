import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import WelcomeLogo from 'src/images/WelcomeLogo'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { restartApp } from 'src/utils/AppRestart'

export const SHOW_RESTART_BUTTON_TIMEOUT = 10000

export function AppLoading() {
  const { t } = useTranslation()
  const [slow, setSlow] = React.useState(false)

  React.useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SHOW_RESTART_BUTTON_TIMEOUT)
    return () => clearTimeout(timer)
  }, [])

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <WelcomeLogo />
        <ActivityIndicator color={Colors.white} testID="AppLoading/Spinner" />
        <Text style={styles.opening}>{t('appLoading.openingV5')}</Text>
        {slow && (
          <View style={styles.slow}>
            <Text style={styles.slowText} testID="AppLoading/Slow">
              {t('appLoading.slowV5')}
            </Text>
            <Button
              onPress={restartApp}
              text={t('common.retry')}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.MEDIUM}
              testID="RestartButton"
            />
          </View>
        )}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    backgroundColor: Colors.primary,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.Thick24,
    paddingHorizontal: Spacing.Thick24,
  },
  opening: {
    ...typeScale.bodyMedium,
    color: Colors.white,
    textAlign: 'center',
  },
  slow: {
    alignItems: 'center',
    gap: Spacing.Regular16,
  },
  slowText: {
    ...typeScale.bodySmall,
    color: Colors.white,
    textAlign: 'center',
  },
})

export default AppLoading
