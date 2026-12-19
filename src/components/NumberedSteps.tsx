import React from 'react'
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  steps: string[]
  style?: StyleProp<ViewStyle>
  testID?: string
}

// Numbered circles with one line each, for short "do this, then this" lists.
export default function NumberedSteps({ steps, style, testID }: Props) {
  return (
    <View style={[styles.list, style]} testID={testID}>
      {steps.map((step, index) => (
        <View key={index} style={styles.row} testID={testID ? `${testID}/${index}` : undefined}>
          <View style={styles.circle}>
            <Text style={styles.number} allowFontScaling={false}>
              {index + 1}
            </Text>
          </View>
          <Text style={styles.text}>{step}</Text>
        </View>
      ))}
    </View>
  )
}

const CIRCLE = 28

const styles = StyleSheet.create({
  list: {
    gap: Spacing.Small12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
  },
  circle: {
    width: CIRCLE,
    height: CIRCLE,
    borderRadius: CIRCLE / 2,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  number: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.white,
  },
  text: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    flex: 1,
  },
})
