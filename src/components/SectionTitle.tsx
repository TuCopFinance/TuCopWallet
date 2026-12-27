import React from 'react'
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native'
import Touchable from 'src/components/Touchable'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'

interface Props {
  title: string
  actionLabel?: string
  onAction?: () => void
  style?: StyleProp<ViewStyle>
  testID?: string
}

export default function SectionTitle({ title, actionLabel, onAction, style, testID }: Props) {
  return (
    <View style={[styles.container, style]} testID={testID}>
      <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
        {title}
      </Text>
      {!!actionLabel && !!onAction && (
        <Touchable
          onPress={onAction}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          testID={testID ? `${testID}/Action` : undefined}
        >
          <Text style={styles.action}>{actionLabel}</Text>
        </Touchable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 24,
  },
  title: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
    flexShrink: 1,
  },
  action: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
})
