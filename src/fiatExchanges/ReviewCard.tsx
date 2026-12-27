import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import InfoIcon from 'src/icons/status/InfoIcon'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// Retirar v5 review card (s3-31, s3-31c, s3-31b): label and value rows, an optional sub line
// under the label, one emphasized total row. `muted` greys the values of an expired quote.
export function ReviewCard({ children, testID }: { children: React.ReactNode; testID?: string }) {
  return (
    <View style={styles.card} testID={testID}>
      {children}
    </View>
  )
}

export function ReviewRow({
  label,
  value,
  sub,
  emphasis,
  muted,
  onInfo,
  infoLabel,
  wrap,
  testID,
}: {
  label: string
  value: string
  sub?: string | null
  emphasis?: boolean
  muted?: boolean
  onInfo?: () => void
  infoLabel?: string
  // A long value that must stay whole: it goes under the label when both do not fit.
  wrap?: boolean
  testID?: string
}) {
  return (
    <View style={[styles.row, wrap && styles.rowWrap]} testID={testID}>
      <View style={wrap ? styles.labelBlockWrap : styles.labelBlock}>
        {onInfo ? (
          <Touchable
            onPress={onInfo}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel={infoLabel ?? label}
            testID={testID ? `${testID}-info` : undefined}
          >
            <View style={styles.labelRow}>
              <Text style={emphasis ? styles.totalLabel : styles.label}>{label}</Text>
              <InfoIcon size={16} color={Colors.gray4} />
            </View>
          </Touchable>
        ) : (
          <Text style={emphasis ? styles.totalLabel : styles.label}>{label}</Text>
        )}
        {!!sub && <Text style={styles.sub}>{sub}</Text>}
      </View>
      <Text
        style={[
          emphasis ? styles.totalValue : styles.value,
          muted && styles.mutedValue,
          wrap && styles.valueWrap,
        ]}
        testID={testID ? `${testID}-value` : undefined}
      >
        {value}
      </Text>
    </View>
  )
}

export function ReviewDivider() {
  return <View style={styles.divider} />
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Small12,
    padding: Spacing.Regular16,
    marginBottom: Spacing.Regular16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: Spacing.Smallest8,
  },
  labelBlock: {
    flex: 1,
    marginRight: Spacing.Small12,
  },
  rowWrap: {
    flexWrap: 'wrap',
  },
  labelBlockWrap: {
    marginRight: Spacing.Small12,
  },
  valueWrap: {
    flexShrink: 1,
    marginLeft: 'auto',
    textAlign: 'right',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  label: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  sub: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  value: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  totalLabel: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  totalValue: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
  },
  mutedValue: {
    color: Colors.gray4,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.gray2,
    marginVertical: Spacing.Smallest8,
  },
})
