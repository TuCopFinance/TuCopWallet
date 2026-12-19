import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import ErrorIcon from 'src/icons/status/Error'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

/** Status block for bottom sheets, where a full StateCard does not fit. */
export default function SheetStatus({
  title,
  body,
  testID,
}: {
  title: string
  body: string
  testID?: string
}) {
  return (
    <View style={styles.container} testID={testID}>
      <View style={styles.ring}>
        <ErrorIcon width={32} color={Colors.errorDark} />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    marginBottom: Spacing.Thick24,
  },
  ring: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.errorLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.Regular16,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    textAlign: 'center',
  },
  body: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    textAlign: 'center',
    marginTop: Spacing.Smallest8,
  },
})
