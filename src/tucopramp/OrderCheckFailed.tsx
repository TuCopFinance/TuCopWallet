import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import StateCard from 'src/components/StateCard'
import { Spacing } from 'src/styles/styles'

// Shown instead of the form when the service is off and the user's order could not be read.
export default function OrderCheckFailed({
  onRetry,
  testID,
}: {
  onRetry: () => void
  testID: string
}) {
  const { t } = useTranslation()
  return (
    <View style={styles.container}>
      <StateCard
        compact
        variant="error"
        title={t('tucopramp.orderCheckFailedTitle')}
        subtitle={t('tucopramp.orderCheckFailedBody')}
        testID={testID}
      />
      <Button
        text={t('tucopramp.retryCta')}
        onPress={onRetry}
        size={BtnSizes.FULL}
        type={BtnTypes.PRIMARY}
        testID={`${testID}/Retry`}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.Regular16,
  },
})
