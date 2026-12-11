import React from 'react'
import { StyleSheet, Text } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { OrderTone } from 'src/tucopramp/orderStatus'

const TONE_COLORS: Record<OrderTone, { text: string; background: string }> = {
  pending: { text: Colors.infoDark, background: Colors.infoLight },
  success: { text: Colors.successDark, background: Colors.successLight },
  warning: { text: Colors.warningDark, background: Colors.warningLight },
  error: { text: Colors.errorDark, background: Colors.errorLight },
  neutral: { text: Colors.gray4, background: Colors.gray1 },
}

export function OrderStatusChip({ tone, label }: { tone: OrderTone; label: string }) {
  const colors = TONE_COLORS[tone]
  return (
    <Text
      style={[styles.chip, { color: colors.text, backgroundColor: colors.background }]}
      testID={`p2p-order-chip-${tone}`}
    >
      {label}
    </Text>
  )
}

export function toneColors(tone: OrderTone) {
  return TONE_COLORS[tone]
}

const styles = StyleSheet.create({
  chip: {
    ...typeScale.labelSmall,
    borderRadius: Spacing.Smallest8,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
})
