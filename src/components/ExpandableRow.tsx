import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Expandable from 'src/components/Expandable'
import Touchable from 'src/components/Touchable'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  title: string
  lines?: string[]
  children?: React.ReactNode
  testID?: string
}

export default function ExpandableRow({ title, lines = [], children, testID }: Props) {
  const [expanded, setExpanded] = useState(false)
  return (
    <View style={styles.container} testID={testID}>
      <Touchable
        onPress={() => setExpanded((value) => !value)}
        style={styles.header}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
        testID={testID ? `${testID}/Toggle` : undefined}
      >
        <Expandable isExpandable isExpanded={expanded} arrowColor={Colors.gray4}>
          <Text style={styles.title}>{title}</Text>
        </Expandable>
      </Touchable>
      {expanded && (
        <View style={styles.body} testID={testID ? `${testID}/Body` : undefined}>
          {lines.map((line) => (
            <Text key={line} style={styles.line}>
              {line}
            </Text>
          ))}
          {children}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  header: {
    minHeight: 48,
    justifyContent: 'center',
  },
  title: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  body: {
    gap: Spacing.Smallest8,
    paddingBottom: Spacing.Regular16,
  },
  line: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
})
