import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import Screen from 'src/components/Screen'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import { navigateHome } from 'src/navigator/NavigationService'
import { Spacing } from 'src/styles/styles'

interface Props {
  title: string
  body: string
  onRetry: () => void
  testID: string
}

// One cancelled-PIN state (s3-32b) for every ramp screen that unlocks on entry: Recargar,
// Retirar and the Bre-B key payment.
export default function RampPinCancelled({ title, body, onRetry, testID }: Props) {
  const { t } = useTranslation()
  return (
    <Screen edges={['bottom']} padding={0}>
      <View style={styles.content}>
        <StateCard variant="info" title={title} subtitle={body} testID={testID} />
      </View>
      <StickyCtaBottom>
        <Button
          text={t('rampOrders.pinRequired.cta')}
          onPress={onRetry}
          type={BtnTypes.PRIMARY}
          size={BtnSizes.FULL}
          testID={`${testID}/EnterPin`}
        />
        <Button
          text={t('rampCommon.backHome')}
          onPress={navigateHome}
          type={BtnTypes.SECONDARY}
          size={BtnSizes.FULL}
          testID={`${testID}/Home`}
        />
      </StickyCtaBottom>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.Regular16,
  },
})
