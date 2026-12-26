import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { RampAction, RampStep } from 'src/fiatExchanges/rampSteps'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// Same header on both ramps: the verb as the screen title and a badge with
// the action and, when the flow knows it, "Paso n de N".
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
    <View style={[styles.badge, style]} testID="ramp-step-badge">
      <Text style={styles.label}>{label ?? t(`rampProviders.badge.${action}`)}</Text>
      {!!step && (
        <Text style={styles.step} testID="ramp-step-badge-step">
          {t('rampProviders.badge.step', { step: step.step, total: step.total })}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  title: { ...typeScale.titleMedium, color: Colors.black, marginBottom: Spacing.Small12 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Small12,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Smallest8,
    marginBottom: Spacing.Regular16,
  },
  label: { ...typeScale.labelSemiBoldSmall, color: Colors.primary },
  step: { ...typeScale.labelSmall, color: Colors.primary },
})
