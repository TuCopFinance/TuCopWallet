import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, KeyboardEvent, Platform, StyleSheet, Text, View } from 'react-native'
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import Touchable from 'src/components/Touchable'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'

// Flow tag emitted on the "percentage_chip_tap" UX signal so we can tell
// which screen a user tapped from in Sentry (send vs gold_buy vs earn, etc).
// Keep values stable, they become Sentry tags and fingerprint segments.
export type EnterAmountOptionsFlow =
  | 'send'
  | 'gold_buy'
  | 'gold_sell'
  | 'earn'
  | 'swap'
  | 'withdraw'
  | 'pay'

export default function EnterAmountOptions({
  onPressAmount,
  selectedAmount,
  testID,
  flow,
  inline = false,
}: {
  onPressAmount(amount: number): void
  selectedAmount: number | null
  testID: string
  flow: EnterAmountOptionsFlow
  // Always shown in the layout (no keyboard to follow), e.g. above a NumberKeypad.
  inline?: boolean
}) {
  const { t } = useTranslation()
  const translateY = useSharedValue(0)
  const [isVisible, setIsVisible] = useState(false)

  const amountOptions = useMemo(() => {
    return [
      {
        amount: 0.25,
        label: t('percentage', { percentage: 25 }),
      },
      {
        amount: 0.5,
        label: t('percentage', { percentage: 50 }),
      },
      {
        amount: 0.75,
        label: t('percentage', { percentage: 75 }),
      },
      {
        amount: 1,
        label: t('maxSymbol'),
      },
    ]
  }, [])

  useEffect(() => {
    // This component should ideally follow the keyboard animation, so it should
    // be visible before the keyboard is shown and dismissed. Sadly Android does
    // not support the keyboardWillShow or keyboardWillHide events.
    const keyboardShowEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const keyboardHideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'

    const showSubscription = Keyboard.addListener(keyboardShowEvent, (event: KeyboardEvent) => {
      setIsVisible(true)
      translateY.value = withTiming(-event.endCoordinates.height, {
        duration: event.duration || 300,
      })
    })
    const hideSubscription = Keyboard.addListener(keyboardHideEvent, (event: KeyboardEvent) => {
      translateY.value = withTiming(0, { duration: event.duration || 300 }, (isFinished) => {
        if (isFinished) {
          runOnJS(setIsVisible)(false)
        }
      })
    })

    return () => {
      showSubscription.remove()
      hideSubscription.remove()
    }
  }, [])

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ translateY: translateY.value }],
    }
  })

  const chips = amountOptions.map(({ amount, label }) => (
    <Touchable
      borderRadius={100}
      key={label}
      onPress={() => onPressAmount(amount)}
      accessibilityRole="button"
      accessibilityState={{ selected: selectedAmount === amount }}
    >
      <View
        style={[
          styles.chip,
          inline && styles.inlineChip,
          { backgroundColor: selectedAmount === amount ? Colors.black : 'transparent' },
        ]}
      >
        <Text
          style={[
            styles.chipText,
            { color: selectedAmount === amount ? Colors.white : Colors.black },
          ]}
        >
          {label}
        </Text>
      </View>
    </Touchable>
  ))

  if (inline) {
    return (
      <View style={styles.inlineContainer} testID={testID}>
        {amountOptions.map(({ amount, label }) => {
          const selected = selectedAmount === amount
          return (
            <View key={label} style={styles.inlineCell}>
              <Touchable
                borderRadius={10}
                onPress={() => onPressAmount(amount)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                // 36 pt chip, 44 pt touch area.
                hitSlop={{ top: 4, bottom: 4 }}
              >
                <View style={[styles.inlineChip, selected && styles.inlineChipSelected]}>
                  <Text style={[styles.inlineChipText, selected && styles.inlineChipTextSelected]}>
                    {label}
                  </Text>
                </View>
              </Touchable>
            </View>
          )
        })}
      </View>
    )
  }

  if (!isVisible) {
    return null
  }

  return (
    <Animated.View
      style={[
        styles.container,
        {
          position: 'absolute',
          bottom: 0,
          width: variables.width,
        },
        animatedStyle,
      ]}
    >
      <View style={styles.contentContainer} testID={testID}>
        {chips}

        <Touchable
          onPress={() => {
            Keyboard.dismiss()
          }}
        >
          <View style={[styles.chip, { borderWidth: 0 }]}>
            <Text style={styles.chipText}>{t('done')}</Text>
          </View>
        </Touchable>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: Colors.gray2,
  },
  contentContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    paddingVertical: Spacing.Small12,
    paddingHorizontal: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 100,
    borderColor: Colors.black,
    paddingVertical: Spacing.Smallest8,
    paddingHorizontal: Spacing.Regular16,
  },
  inlineContainer: {
    flexDirection: 'row',
    width: '100%',
    gap: Spacing.Smallest8,
  },
  inlineCell: {
    flex: 1,
  },
  inlineChip: {
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primary10,
  },
  inlineChipSelected: {
    backgroundColor: Colors.primary,
  },
  inlineChipText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  inlineChipTextSelected: {
    color: Colors.white,
  },
  chipText: {
    ...typeScale.labelSemiBoldXSmall,
  },
})
