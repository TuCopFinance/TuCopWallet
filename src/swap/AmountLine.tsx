import React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import Touchable from 'src/components/Touchable'
import Warning from 'src/icons/status/Warning'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

export interface LineAction {
  label: string
  onPress(): void
  testID: string
  // Under the text instead of beside it: for a long label, which would
  // squeeze the text into a thin column on a narrow phone.
  below?: boolean
}

export type AmountLine =
  | { kind: 'info'; left: string; right?: string }
  | { kind: 'quoting' }
  // tone warning: a loss the person may still accept, not a stop.
  | { kind: 'error'; text: string; action?: LineAction; tone?: 'warning' }
  | { kind: 'empty' }

// The one line under an amount (Cambiar and Oro amount steps): what you get
// and the fee, "Buscando el mejor precio…", or the error with its action.
export default function AmountLineView({
  line,
  testID,
  compact = false,
}: {
  line: AmountLine
  testID: string
  // In a fixed footer the line only takes the height of its text.
  compact?: boolean
}) {
  const { t } = useTranslation()
  const lineStyle = compact ? [styles.line, styles.lineCompact] : styles.line
  if (line.kind === 'empty') return <View style={lineStyle} testID={`${testID}/Line`} />
  if (line.kind === 'quoting') {
    return (
      <View style={lineStyle} testID={`${testID}/Line`} accessibilityLiveRegion="polite">
        <View style={styles.quoting}>
          <ActivityIndicator size="small" color={Colors.primary} />
          <Text style={styles.lineInfo} testID={`${testID}/Quoting`}>
            {t('swapFlow.amount.quoting')}
          </Text>
        </View>
      </View>
    )
  }
  if (line.kind === 'error') {
    const below = !!line.action?.below
    return (
      <View
        style={below ? [lineStyle, styles.lineStacked] : lineStyle}
        testID={`${testID}/Line`}
        accessibilityLiveRegion="polite"
      >
        <View style={below ? [styles.errorText, styles.errorTextStacked] : styles.errorText}>
          <Warning
            color={line.tone === 'warning' ? Colors.warningDark : Colors.errorDark}
            size={16}
          />
          <Text
            style={
              line.tone === 'warning' ? [styles.lineError, styles.lineWarning] : styles.lineError
            }
            testID={`${testID}/LineError`}
          >
            {line.text}
          </Text>
        </View>
        {line.action && (
          <Touchable
            onPress={line.action.onPress}
            style={below ? [styles.lineAction, styles.lineActionBelow] : styles.lineAction}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            testID={line.action.testID}
            accessibilityRole="button"
          >
            <Text style={styles.lineActionText}>{line.action.label}</Text>
          </Touchable>
        )}
      </View>
    )
  }
  return (
    <View style={lineStyle} testID={`${testID}/Line`}>
      <Text style={styles.lineInfo} testID={`${testID}/LineInfo`}>
        {line.left}
      </Text>
      {!!line.right && (
        <Text style={styles.lineInfo} testID={`${testID}/LineFee`}>
          {line.right}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.Smallest8,
    minHeight: 44,
  },
  lineCompact: {
    minHeight: 20,
  },
  quoting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  errorText: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
  },
  lineError: {
    ...typeScale.bodyXSmall,
    color: Colors.errorDark,
    flexShrink: 1,
  },
  lineWarning: {
    color: Colors.warningDark,
  },
  lineStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'center',
    gap: Spacing.Tiny4,
  },
  errorTextStacked: {
    flex: 0,
  },
  lineAction: {
    minHeight: 44,
    justifyContent: 'center',
  },
  // Lines up with the text after the 16 pt icon and its 4 pt gap.
  lineActionBelow: {
    alignSelf: 'flex-start',
    marginLeft: 20,
    minHeight: 32,
  },
  lineActionText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
    textDecorationLine: 'underline',
  },
  lineInfo: {
    ...typeScale.bodyXSmall,
    color: Colors.black,
    flexShrink: 1,
  },
})
