import React, { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// Tappable option row of the Invertir choice screens: icon, title, subtitle, chevron.
export default function OptionRow({
  icon,
  title,
  subtitle,
  onPress,
  testID,
}: {
  icon: ReactNode
  title: string
  subtitle: string
  onPress: () => void
  testID: string
}) {
  return (
    <Touchable onPress={onPress} testID={testID} accessibilityLabel={`${title}, ${subtitle}`}>
      <View style={styles.row}>
        <View style={styles.rowIcon}>{icon}</View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>{title}</Text>
          <Text style={styles.rowSubtitle}>{subtitle}</Text>
        </View>
        <ForwardChevron color={Colors.gray4} />
      </View>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Regular16,
    minHeight: 64,
    paddingVertical: Spacing.Smallest8,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  rowIcon: { width: 24, alignItems: 'center' },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { ...typeScale.labelMedium, color: Colors.black },
  rowSubtitle: { ...typeScale.bodySmall, color: Colors.gray4 },
})
