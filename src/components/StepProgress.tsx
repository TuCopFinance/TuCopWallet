import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  step: number
  totalSteps: number
  testID?: string
}

export default function StepProgress({ step, totalSteps, testID = 'StepProgress' }: Props) {
  const { t } = useTranslation()
  const label = t('registrationSteps', { step, totalSteps })
  return (
    <View
      style={styles.container}
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: totalSteps, now: step }}
    >
      <View style={styles.bar}>
        {Array.from({ length: totalSteps }, (_, index) => (
          <View
            key={index}
            style={[styles.segment, index < step ? styles.segmentDone : styles.segmentPending]}
          />
        ))}
      </View>
      <Text style={styles.label}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.Smallest8,
  },
  bar: {
    flexDirection: 'row',
    gap: Spacing.Tiny4,
  },
  segment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  segmentDone: {
    backgroundColor: Colors.primary,
  },
  segmentPending: {
    backgroundColor: Colors.gray2,
  },
  label: {
    ...typeScale.labelXSmall,
    color: Colors.gray4,
  },
})
