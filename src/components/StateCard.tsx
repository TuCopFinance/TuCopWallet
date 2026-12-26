import React, { ReactNode } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import Celebration from 'src/icons/misc/Celebration'
import ErrorIcon from 'src/icons/status/Error'
import InfoIcon from 'src/icons/status/InfoIcon'
import Warning from 'src/icons/status/Warning'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { getShadowStyle, Shadow, Spacing } from 'src/styles/styles'

type StateVariant = 'success' | 'error' | 'warning' | 'info' | 'loading'

interface Props {
  variant: StateVariant
  title: string
  subtitle?: string
  icon?: ReactNode
  children?: ReactNode
  testID?: string
  // Smaller icon and no card frame, for a state that shares the screen with its buttons and
  // must fit small phones without scrolling.
  compact?: boolean
}

const ICON_SIZE = 64
const COMPACT_ICON_SIZE = 32

function defaultIcon(variant: StateVariant, size: number): ReactNode {
  switch (variant) {
    case 'success':
      return <Celebration size={size} color={Colors.primary} />
    case 'error':
      return <ErrorIcon width={size} color={Colors.errorDark} />
    case 'warning':
      return <Warning size={size} color={Colors.warningDark} />
    case 'info':
      return <InfoIcon size={size} color={Colors.infoDark} />
    case 'loading':
      return <ActivityIndicator size="large" color={Colors.primary} />
  }
}

function iconBgColor(variant: StateVariant): string {
  switch (variant) {
    case 'success':
      return Colors.successLight
    case 'error':
      return Colors.errorLight
    case 'warning':
      return Colors.warningLight
    case 'info':
      return Colors.infoLight
    case 'loading':
      return Colors.gray1
  }
}

export default function StateCard({
  variant,
  title,
  subtitle,
  icon,
  children,
  testID,
  compact = false,
}: Props) {
  return (
    <View style={compact ? styles.compact : styles.card} testID={testID}>
      <View
        style={[
          styles.iconContainer,
          compact && styles.compactIconContainer,
          { backgroundColor: iconBgColor(variant) },
        ]}
      >
        {icon ?? defaultIcon(variant, compact ? COMPACT_ICON_SIZE : ICON_SIZE)}
      </View>
      <Text style={[styles.title, compact && styles.compactTitle]}>{title}</Text>
      {!!subtitle && (
        <Text style={[styles.subtitle, compact && styles.compactSubtitle]}>{subtitle}</Text>
      )}
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.gray1,
    borderRadius: 16,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Large32,
    alignItems: 'center',
    alignSelf: 'stretch',
    ...getShadowStyle(Shadow.Soft),
    borderWidth: 1,
    borderColor: Colors.gray2,
    marginVertical: Spacing.Smallest8,
  },
  compact: {
    alignItems: 'center',
    alignSelf: 'stretch',
    paddingVertical: Spacing.Regular16,
  },
  compactIconContainer: {
    width: 56,
    height: 56,
    borderRadius: 28,
    marginBottom: Spacing.Regular16,
  },
  compactTitle: { paddingTop: 0, paddingBottom: Spacing.Smallest8 },
  compactSubtitle: { marginBottom: 0 },
  iconContainer: {
    width: 120,
    height: 120,
    borderRadius: 60,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.Thick24,
  },
  title: {
    ...typeScale.labelLarge,
    color: Colors.black,
    textAlign: 'center',
    paddingTop: Spacing.Smallest8,
    paddingBottom: Spacing.Regular16,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Large32,
  },
})
