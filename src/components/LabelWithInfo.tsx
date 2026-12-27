import React from 'react'
import { StyleProp, StyleSheet, Text, TextStyle, ViewStyle } from 'react-native'
import Touchable from 'src/components/Touchable'

import InfoIcon from 'src/icons/status/InfoIcon'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

// Pattern [i] of the design system: a label whose extra detail opens in a sheet when the info
// icon is tapped. Use it for rows without a value; keep the detail out of the screen.
export function LabelWithInfo({
  label,
  onPress,
  labelStyle,
  iconSize = 16,
  testID,
  style,
  numberOfLines,
}: {
  label: string
  onPress?: () => void
  labelStyle?: StyleProp<TextStyle>
  iconSize?: number
  testID?: string
  style?: StyleProp<ViewStyle>
  // Default is unlimited (wrap) so short labels never truncate to "Depós..."
  // when the value column pushes the label narrow. Callers that must keep a
  // single line can pass `numberOfLines={1}` explicitly.
  numberOfLines?: number
}) {
  return (
    <Touchable
      testID={testID}
      style={[styles.touchable, style]}
      onPress={onPress}
      disabled={!onPress}
    >
      <>
        <Text style={[styles.labelText, labelStyle]} numberOfLines={numberOfLines}>
          {label}
        </Text>
        {onPress && <InfoIcon size={iconSize} color={Colors.gray4} />}
      </>
    </Touchable>
  )
}

const styles = StyleSheet.create({
  touchable: {
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.Tiny4,
    alignItems: 'center',
    paddingRight: 20, // Prevents Icon from being cut off on long labels
    minWidth: '25%',
    color: Colors.gray3,
  },
  labelText: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    flexWrap: 'wrap',
    textAlign: 'left',
  },
})
