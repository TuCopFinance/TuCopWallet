import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Backspace from 'src/icons/auth/Backspace'
import Colors from 'src/styles/colors'
import { Inter } from 'src/styles/fonts'
import { SMALL_SCREEN_HEIGHT } from 'src/styles/screenSize'

interface Props {
  onDigitPress: (digit: number) => void
  onBackspacePress: () => void
  onDecimalPress?: () => void
  onBackspaceLongPress?: () => void
  decimalSeparator?: string
  // Kept for callers; the flat keypad sizes itself by window height.
  compact?: boolean
  testID?: string
}

export { SMALL_SCREEN_HEIGHT }

function FlatKey({
  onPress,
  onLongPress,
  testID,
  accessibilityLabel,
  size,
  children,
}: {
  onPress?: () => void
  onLongPress?: () => void
  testID?: string
  accessibilityLabel?: string
  size: KeySize
  children?: React.ReactNode
}) {
  const height = size === 'small' ? flat.keySmall : size === 'medium' ? flat.keyMedium : flat.key
  if (!onPress) return <View style={[flat.cell, height]} />
  return (
    <Pressable
      style={({ pressed }) => [flat.cell, height, pressed && flat.pressed]}
      onPress={onPress}
      onLongPress={onLongPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {children}
    </Pressable>
  )
}

type KeySize = 'small' | 'medium' | 'tall'
const TALL_SCREEN_HEIGHT = 844

// Amount keypad: a plain 3x4 grid, no circles or shadows, so the amount card above it
// stays in view on every phone size.
export default function NumberKeypad(props: Props) {
  const { t } = useTranslation()
  const { height } = useWindowDimensions()
  const size: KeySize =
    height < SMALL_SCREEN_HEIGHT ? 'small' : height < TALL_SCREEN_HEIGHT ? 'medium' : 'tall'
  const digit = (d: number) => (
    <FlatKey key={d} size={size} testID={`digit${d}`} onPress={() => props.onDigitPress(d)}>
      <Text allowFontScaling={false} style={flat.digit}>
        {d}
      </Text>
    </FlatKey>
  )
  const hasDecimal = !!props.decimalSeparator && !!props.onDecimalPress
  return (
    <View style={[flat.container, size === 'small' && flat.containerSmall]} testID={props.testID}>
      <View style={flat.row}>{[1, 2, 3].map(digit)}</View>
      <View style={flat.row}>{[4, 5, 6].map(digit)}</View>
      <View style={flat.row}>{[7, 8, 9].map(digit)}</View>
      <View style={flat.row}>
        {hasDecimal ? (
          <FlatKey
            size={size}
            testID={`digit${props.decimalSeparator}`}
            onPress={props.onDecimalPress}
          >
            <Text allowFontScaling={false} style={flat.digit}>
              {props.decimalSeparator}
            </Text>
          </FlatKey>
        ) : (
          <FlatKey size={size} />
        )}
        {digit(0)}
        <FlatKey
          size={size}
          testID="Backspace"
          accessibilityLabel={t('numberKeypad.deleteDigit')}
          onPress={props.onBackspacePress}
          onLongPress={props.onBackspaceLongPress}
        >
          <Backspace color={Colors.black} />
        </FlatKey>
      </View>
    </View>
  )
}

const flat = StyleSheet.create({
  container: {
    width: '100%',
    flexShrink: 0,
    gap: 4,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  cell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  key: {
    height: 60,
  },
  keyMedium: {
    height: 52,
  },
  keySmall: {
    height: 44,
  },
  containerSmall: {
    gap: 0,
  },
  pressed: {
    backgroundColor: Colors.gray1,
  },
  digit: {
    fontFamily: Inter.Medium,
    fontSize: 28,
    lineHeight: 34,
    color: Colors.black,
  },
})
