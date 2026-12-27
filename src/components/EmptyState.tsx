import React, { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface Props {
  // The icon of the section the list belongs to (tab icon), in primary blue.
  icon: ReactNode
  title: string
  body?: string
  // Only a link or small action that belongs to the list; screen buttons go in StickyCtaBottom.
  children?: ReactNode
  testID?: string
}

export default function EmptyState({ icon, title, body, children, testID }: Props) {
  return (
    <View style={styles.container} testID={testID}>
      <View style={styles.icon}>{icon}</View>
      <Text style={styles.title}>{title}</Text>
      {!!body && <Text style={styles.body}>{body}</Text>}
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    alignSelf: 'stretch',
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Large32,
    gap: Spacing.Smallest8,
  },
  icon: {
    marginBottom: Spacing.Smallest8,
  },
  title: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    textAlign: 'center',
  },
  body: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    textAlign: 'center',
  },
})
