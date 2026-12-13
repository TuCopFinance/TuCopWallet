import React, { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

export interface ReviewBoxRow {
  label: string
  value: string
  // First row of a review: the amount the screen is about.
  strong?: boolean
  valueColor?: Colors
  sub?: string
  onPress?: () => void
  icon?: ReactNode
  // Draws a divider above this row.
  dividerBefore?: boolean
  testID?: string
}

// Gray box of label / value rows used by the Invertir detail and review screens.
export default function ReviewBox({ rows, testID }: { rows: ReviewBoxRow[]; testID?: string }) {
  return (
    <View style={styles.box} testID={testID}>
      {rows.map((row, index) => {
        const content = (
          <View style={styles.row}>
            <View style={styles.labelWrap}>
              <Text style={styles.label}>{row.label}</Text>
              {row.icon}
            </View>
            <View style={styles.valueWrap}>
              <Text
                style={[
                  row.strong ? styles.valueStrong : styles.value,
                  row.valueColor ? { color: row.valueColor } : null,
                ]}
                testID={row.testID ? `${row.testID}/value` : undefined}
              >
                {row.value}
              </Text>
              {row.sub ? <Text style={styles.sub}>{row.sub}</Text> : null}
            </View>
          </View>
        )
        return (
          <View key={`${row.label}-${index}`} testID={row.testID}>
            {row.dividerBefore ? <View style={styles.divider} /> : null}
            {row.onPress ? (
              <Touchable
                onPress={row.onPress}
                style={styles.touchable}
                accessibilityLabel={`${row.label}, ${row.value}`}
                testID={row.testID ? `${row.testID}/press` : undefined}
              >
                {content}
              </Touchable>
            ) : (
              content
            )}
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: Colors.gray1,
    borderRadius: 16,
    padding: Spacing.Regular16,
    gap: Spacing.Small12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.Smallest8,
  },
  touchable: {
    minHeight: 44,
    justifyContent: 'center',
  },
  labelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
    flexShrink: 1,
  },
  label: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  valueWrap: {
    alignItems: 'flex-end',
    flexShrink: 1,
  },
  value: {
    ...typeScale.labelSmall,
    color: Colors.black,
    textAlign: 'right',
  },
  valueStrong: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    textAlign: 'right',
  },
  sub: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
    textAlign: 'right',
  },
  divider: {
    height: 1,
    backgroundColor: Colors.gray2,
    marginBottom: Spacing.Small12,
  },
})
