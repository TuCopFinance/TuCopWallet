import React from 'react'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import LinearGradient from 'react-native-linear-gradient'
import Touchable from 'src/components/Touchable'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Layout } from 'src/styles/layout'
import { compact, LABEL_MAX_FONT_SCALE, TITLE_MAX_FONT_SCALE } from 'src/styles/screenSize'
import { Spacing } from 'src/styles/styles'

export interface BalanceBlockAction {
  id: string
  label: string
  icon: React.ReactNode
  onPress: () => void
  testID?: string
}

interface Props {
  label: string
  labelAccessory?: React.ReactNode
  amount: string
  secondary?: string
  tone?: 'brand' | 'dollars'
  actions?: BalanceBlockAction[]
  empty?: {
    text: string
    ctaLabel: string
    onPress: () => void
    testID?: string
    secondary?: { label: string; onPress: () => void; testID?: string }
  }
  testID?: string
}

const GRADIENTS: Record<NonNullable<Props['tone']>, string[]> = {
  brand: [Colors.primary, Colors.balanceCardBlueStart, Colors.balanceCardBlueMid],
  dollars: [Colors.balanceCardGreenStart, Colors.balanceCardGreenMid],
}

const SMALL_SCREEN_WIDTH = 360

export default function BalanceBlock({
  label,
  labelAccessory,
  amount,
  secondary,
  tone = 'brand',
  actions,
  empty,
  testID,
}: Props) {
  const { width } = useWindowDimensions()
  return (
    <LinearGradient
      colors={GRADIENTS[tone]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1.2 }}
      style={styles.block}
      testID={testID}
    >
      <View style={styles.ringTop} pointerEvents="none" />
      <View style={styles.ringBottom} pointerEvents="none" />
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        {labelAccessory}
      </View>
      <Text
        style={[styles.amount, width < SMALL_SCREEN_WIDTH && styles.amountSmall]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        maxFontSizeMultiplier={TITLE_MAX_FONT_SCALE}
        testID={testID ? `${testID}/Amount` : undefined}
      >
        {amount}
      </Text>
      {!!secondary && !empty && <Text style={styles.secondary}>{secondary}</Text>}
      {empty ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{empty.text}</Text>
          <Touchable
            onPress={empty.onPress}
            style={styles.emptyButton}
            borderRadius={24}
            testID={empty.testID}
            accessibilityRole="button"
          >
            <Text style={styles.emptyButtonText}>{empty.ctaLabel}</Text>
          </Touchable>
          {!!empty.secondary && (
            <Touchable
              onPress={empty.secondary.onPress}
              style={styles.emptySecondary}
              borderRadius={24}
              testID={empty.secondary.testID}
              accessibilityRole="button"
            >
              <Text style={styles.emptySecondaryText}>{empty.secondary.label}</Text>
            </Touchable>
          )}
        </View>
      ) : (
        !!actions?.length && (
          <View style={styles.actions}>
            {actions.map((action) => (
              <View style={styles.action} key={action.id}>
                <Touchable
                  onPress={action.onPress}
                  borderRadius={16}
                  testID={action.testID}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                >
                  <View style={styles.actionInner}>
                    <View style={styles.actionIcon}>{action.icon}</View>
                    <Text
                      style={styles.actionLabel}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                      maxFontSizeMultiplier={LABEL_MAX_FONT_SCALE}
                    >
                      {action.label}
                    </Text>
                  </View>
                </Touchable>
              </View>
            ))}
          </View>
        )
      )}
    </LinearGradient>
  )
}

const styles = StyleSheet.create({
  block: {
    overflow: 'hidden',
    borderRadius: Layout.blockRadius,
    padding: Layout.cardPadding,
    paddingTop: Spacing.Small12,
    gap: Spacing.Tiny4,
  },
  ringTop: {
    position: 'absolute',
    right: -40,
    top: -70,
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  ringBottom: {
    position: 'absolute',
    right: -60,
    bottom: -90,
    width: 220,
    height: 220,
    borderRadius: 110,
    borderWidth: 28,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    ...typeScale.labelSmall,
    color: 'rgba(255,255,255,0.85)',
    paddingVertical: 6,
  },
  amount: {
    ...typeScale.titleLarge,
    fontSize: 34,
    lineHeight: 42,
    color: Colors.white,
  },
  amountSmall: {
    fontSize: 28,
    lineHeight: 36,
  },
  secondary: {
    ...typeScale.bodySmall,
    color: 'rgba(255,255,255,0.8)',
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.Smallest8,
    marginTop: Spacing.Regular16,
  },
  action: {
    flex: 1,
    paddingVertical: Spacing.Tiny4,
  },
  actionInner: {
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
  },
  actionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    ...compact(typeScale.labelSemiBoldSmall, typeScale.labelSemiBoldXSmall),
    color: Colors.white,
  },
  emptyBox: {
    gap: Spacing.Small12,
    marginTop: Spacing.Small12,
  },
  emptyText: {
    ...typeScale.bodySmall,
    color: Colors.white,
  },
  emptyButton: {
    backgroundColor: Colors.white,
    borderRadius: 24,
    minHeight: 44,
    paddingVertical: Spacing.Small12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyButtonText: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
  },
  emptySecondary: {
    borderRadius: 24,
    minHeight: 44,
    paddingVertical: Spacing.Smallest8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptySecondaryText: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.white,
  },
})
