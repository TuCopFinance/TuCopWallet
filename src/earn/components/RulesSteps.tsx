import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  rules: string[]
  testID?: string
}

// Numbered list of short rules (24 px circles). Used by the invest intro,
// the rules sheets and the "how it works" sheet.
export default function RulesSteps({ rules, testID = 'RulesSteps' }: Props) {
  return (
    <View style={styles.list} testID={testID}>
      {rules.map((rule, index) => (
        <View key={index} style={styles.row} testID={`${testID}/${index}`}>
          <View style={styles.circle}>
            <Text style={styles.number}>{index + 1}</Text>
          </View>
          <Text style={styles.text}>{rule}</Text>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  list: {
    gap: Spacing.Regular16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.Small12,
  },
  circle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  number: {
    ...typeScale.labelSemiBoldXSmall,
    color: Colors.primary,
  },
  text: {
    ...typeScale.bodySmall,
    color: Colors.black,
    flex: 1,
  },
})
