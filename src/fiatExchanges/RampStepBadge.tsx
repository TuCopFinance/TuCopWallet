import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import StepProgress from 'src/components/StepProgress'
import { RampAction, RampStep } from 'src/fiatExchanges/rampSteps'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// Same header on both ramps: the verb as the screen title, the step bar when
// the flow knows it, and the action or service name on its own line.
export function RampTitle({ action, style }: { action: RampAction; style?: object }) {
  const { t } = useTranslation()
  return (
    <Text style={[styles.title, style]} testID="ramp-title">
      {t(`rampProviders.actions.${action}`)}
    </Text>
  )
}

export default function RampStepBadge({
  action,
  step,
  label,
  style,
}: {
  action: RampAction
  step?: RampStep | null
  // In place of the action, e.g. the service name on a step that runs inside one service.
  label?: string
  style?: object
}) {
  const { t } = useTranslation()
  return (
    <View style={[styles.container, style]} testID="ramp-step-badge">
      {!!step && (
        <StepProgress step={step.step} totalSteps={step.total} testID="ramp-step-badge-step" />
      )}
      <Text style={styles.label}>{label ?? t(`rampProviders.badge.${action}`)}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  title: { ...typeScale.titleMedium, color: Colors.black, marginBottom: Spacing.Small12 },
  container: {
    gap: Spacing.Smallest8,
    marginBottom: Spacing.Regular16,
  },
  label: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
})
