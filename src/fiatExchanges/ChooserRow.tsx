import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  testID: string
  icon: React.ReactNode
  // First line: the service name, or the headline when the row is not a service.
  serviceName?: string | null
  headline?: string
  // Second line, one sentence.
  body: string
  // Short form (Retirar step 3): the service name and this one line only; a reason for a row
  // that cannot be used takes the line's place.
  summary?: string | null
  // Short tag next to the service name ("La ultima vez").
  pill?: string | null
  // Set when the row cannot be used: the pill reads "No disponible" and this
  // reason replaces the body.
  disabledReason?: string | null
  disabledPill?: string | null
  // Off with no reason line: the pill alone says it is not available.
  disabled?: boolean
  onPress: () => void
  footer?: React.ReactNode
}

// One option of the Recargar / Retirar choosers: a name and one line.
export default function ChooserRow({
  testID,
  icon,
  serviceName,
  headline,
  body,
  summary,
  pill,
  disabledReason,
  disabledPill,
  disabled: disabledProp,
  onPress,
  footer,
}: Props) {
  const disabled = !!disabledProp || !!disabledReason
  const short = !!summary
  // The pill already says it is not available; a reason that only repeats it is dropped.
  const reason = disabledReason && disabledReason !== disabledPill ? disabledReason : null
  const accessibilityLabel = [
    serviceName ?? headline,
    disabled ? disabledPill : pill,
    ...(short ? [disabled ? reason : summary] : [headline, body, reason]),
  ]
    .filter(Boolean)
    .join('. ')
  return (
    <View style={styles.container}>
      <Touchable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        testID={testID}
        borderRadius={Spacing.Small12}
      >
        <View style={styles.row}>
          <View style={styles.iconTile}>{icon}</View>
          <View style={styles.text}>
            {serviceName ? (
              <View style={styles.nameRow}>
                <Text style={[styles.serviceName, disabled && styles.muted]}>{serviceName}</Text>
                {disabled && disabledPill ? (
                  <Text style={[styles.pill, styles.pillDisabled]} testID={`${testID}-pill`}>
                    {disabledPill}
                  </Text>
                ) : pill ? (
                  <Text style={styles.pill} testID={`${testID}-pill`}>
                    {pill}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {short ? (
              disabled && !reason ? null : (
                <Text
                  style={styles.summary}
                  testID={disabled ? `${testID}-note` : `${testID}-summary`}
                >
                  {disabled ? reason : summary}
                </Text>
              )
            ) : (
              <>
                {headline ? (
                  <Text style={[styles.headline, disabled && styles.muted]}>{headline}</Text>
                ) : null}
                <Text style={styles.body}>{body}</Text>
              </>
            )}
            {!short && reason ? (
              <Text style={styles.body} testID={`${testID}-note`}>
                {reason}
              </Text>
            ) : null}
          </View>
          {disabled ? null : <ForwardChevron height={12} color={Colors.gray4} />}
        </View>
      </Touchable>
      {footer}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.Smallest8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 72,
    padding: Spacing.Regular16,
    borderRadius: Spacing.Small12,
    borderWidth: 1,
    borderColor: Colors.gray2,
    backgroundColor: Colors.white,
    gap: Spacing.Small12,
  },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: Spacing.Small12,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
    gap: Spacing.Tiny4,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.Smallest8,
  },
  serviceName: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  headline: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  body: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  // Secondary line of the short form: small and grey, so the service name leads.
  summary: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  muted: {
    color: Colors.gray4,
  },
  pill: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.primary,
    backgroundColor: Colors.primary10,
    borderRadius: Spacing.Smallest8,
    paddingHorizontal: Spacing.Smallest8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  pillDisabled: {
    color: Colors.gray4,
    backgroundColor: Colors.gray2,
  },
})
