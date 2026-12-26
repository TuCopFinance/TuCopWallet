import React from 'react'
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native'
import Touchable from 'src/components/Touchable'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'
import { Spacing } from 'src/styles/styles'

interface Props {
  icon?: React.ReactNode
  title: string
  subtitle?: string
  right?: React.ReactNode
  onPress?: () => void
  chevron?: boolean
  variant?: 'plain' | 'card'
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}

export default function OptionRow({
  icon,
  title,
  subtitle,
  right,
  onPress,
  chevron = true,
  variant = 'plain',
  disabled = false,
  style,
  testID,
}: Props) {
  const content = (
    <View style={[styles.row, variant === 'card' && styles.card, disabled && styles.disabled]}>
      {!!icon && (
        <View style={[styles.iconCircle, variant === 'card' && styles.iconCircleOnCard]}>
          {icon}
        </View>
      )}
      <View style={styles.texts}>
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
      </View>
      {typeof right === 'string' ? (
        <Text style={styles.rightText} numberOfLines={1}>
          {right}
        </Text>
      ) : (
        right
      )}
      {chevron && !!onPress && <ForwardChevron color={Colors.gray4} height={16} />}
    </View>
  )

  if (!onPress) {
    return (
      <View style={style} testID={testID}>
        {content}
      </View>
    )
  }

  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      borderRadius={variant === 'card' ? Layout.listRadius : undefined}
      style={style}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
    >
      {content}
    </Touchable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 56,
    paddingVertical: Spacing.Small12,
  },
  card: {
    backgroundColor: Colors.gray1,
    borderRadius: Layout.listRadius,
    paddingHorizontal: Layout.cardPadding,
  },
  disabled: {
    opacity: 0.5,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.primary10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleOnCard: {
    backgroundColor: Colors.white,
  },
  texts: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  subtitle: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  rightText: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    maxWidth: '40%',
  },
})
