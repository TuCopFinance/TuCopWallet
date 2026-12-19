import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

export type StatusPillVariant = 'success' | 'warning' | 'info' | 'error' | 'neutral'

interface Props {
  label: string
  variant: StatusPillVariant
  testID?: string
}

const PILL_COLORS: Record<StatusPillVariant, { background: string; text: string }> = {
  success: { background: Colors.successLight, text: Colors.successDark },
  // warningDark on warningLight is below 4.5:1, so the warning pill uses black text.
  warning: { background: Colors.warningLight, text: Colors.black },
  info: { background: Colors.infoLight, text: Colors.infoDark },
  error: { background: Colors.errorLight, text: Colors.errorDark },
  neutral: { background: Colors.gray1, text: Colors.gray4 },
}

export default function StatusPill({ label, variant, testID }: Props) {
  const colors = PILL_COLORS[variant]
  return (
    <View style={[styles.pill, { backgroundColor: colors.background }]} testID={testID}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  pill: {
    borderRadius: 100,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
    alignSelf: 'flex-start',
  },
  label: {
    ...typeScale.labelSemiBoldXSmall,
  },
})
