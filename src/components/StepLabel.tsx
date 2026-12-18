import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'

interface Props {
  step: number
  total: number
}

export default function StepLabel({ step, total }: Props) {
  const { t } = useTranslation()
  return (
    <Text style={styles.text} testID="StepLabel">
      {t('rampProviders.badge.step', { step, total })}
    </Text>
  )
}

const styles = StyleSheet.create({
  text: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
    textAlign: 'center',
  },
})
