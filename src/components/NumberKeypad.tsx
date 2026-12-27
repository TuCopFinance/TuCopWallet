import * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  useWindowDimensions,
  View,
} from 'react-native'
import { Shadow } from 'react-native-shadow-2'
import Touchable from 'src/components/Touchable'
import Backspace from 'src/icons/auth/Backspace'
import Colors from 'src/styles/colors'
import { Inter, typeScale } from 'src/styles/fonts'

interface Props {
  onDigitPress: (digit: number) => void
  onBackspacePress: () => void
  onDecimalPress?: () => void
  onBackspaceLongPress?: () => void
  decimalSeparator?: string
  // Tighter rows and no bottom space, so a button below fits on small phones.
  compact?: boolean
  // 'round' keeps the shadowed circles; only the PIN screen uses it until its look is agreed.
  variant?: 'flat' | 'round'
  testID?: string
}

export const SMALL_SCREEN_HEIGHT = 740

function DigitButton({
  digit,
  onDigitPress,
  digitStyle,
}: {
  digit: number
  onDigitPress: (digit: number) => void
  digitStyle: StyleProp<TextStyle>
}) {
  const onPress = () => onDigitPress(digit)

  return (
    <Shadow
      style={styles.shadow}
      distance={10}
      offset={[0, 4]}
      startColor="rgba(190, 201, 255, 0.28)"
    >
      <Touchable style={digitStyle} testID={`digit${digit}`} borderless={true} onPress={onPress}>
        <Text allowFontScaling={false} style={digitStyle}>
          {digit}
        </Text>
      </Touchable>
    </Shadow>
  )
}

function RoundKeypad(props: Props) {
  const { height } = useWindowDimensions()
  const small = !!props.compact && height < SMALL_SCREEN_HEIGHT
  const compactStyle = props.compact
    ? { gap: small ? 2 : 14, paddingBottom: 0, marginBottom: 0 }
    : null
  const digitStyle = small ? [styles.digit, styles.smallDigit] : styles.digit
  return (
    <View style={compactStyle ? [styles.container, compactStyle] : styles.container}>
      <View style={styles.row}>
        <DigitButton digit={1} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
        <DigitButton digit={2} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
        <DigitButton digit={3} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
      </View>
      <View style={styles.row}>
        <DigitButton digit={4} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
        <DigitButton digit={5} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
        <DigitButton digit={6} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
      </View>
      <View style={styles.row}>
        <DigitButton digit={7} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
        <DigitButton digit={8} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
        <DigitButton digit={9} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
      </View>
      <View style={styles.row}>
        {props.decimalSeparator && props.onDecimalPress ? (
          <Touchable
            borderless={true}
            onPress={props.onDecimalPress}
            testID={`digit${props.decimalSeparator}`}
          >
            <Text style={digitStyle}>{props.decimalSeparator}</Text>
          </Touchable>
        ) : (
          <View style={digitStyle} />
        )}
        <DigitButton digit={0} onDigitPress={props.onDigitPress} digitStyle={digitStyle} />
        <Touchable
          testID="Backspace"
          borderless={true}
          onPress={props.onBackspacePress}
          onLongPress={props.onBackspaceLongPress}
        >
          <View style={digitStyle}>
            <Backspace />
          </View>
        </Touchable>
      </View>
    </View>
  )
}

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
function FlatKeypad(props: Props) {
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
          accessibilityLabel={t('sendFlow.address.clear') ?? undefined}
          onPress={props.onBackspacePress}
          onLongPress={props.onBackspaceLongPress}
        >
          <Backspace color={Colors.black} />
        </FlatKey>
      </View>
    </View>
  )
}

export default function NumberKeypad(props: Props) {
  return props.variant === 'round' ? <RoundKeypad {...props} /> : <FlatKeypad {...props} />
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

const styles = StyleSheet.create({
  container: {
    width: 300,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    flexShrink: 0,
    display: 'flex',
    gap: 38,
    flexWrap: 'wrap',
    paddingBottom: 20,
    marginBottom: 20,
  },
  row: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  digit: {
    ...typeScale.titleLarge,
    borderRadius: 80,
    width: 56,
    height: 56,
    backgroundColor: Colors.white,
    lineHeight: 56,
    justifyContent: 'center',
    textAlign: 'center',
    alignItems: 'center',
    textAlignVertical: 'center',
    color: Colors.primary,
    borderColor: Colors.white,
  },
  smallDigit: {
    width: 44,
    height: 44,
    lineHeight: 44,
  },
  shadow: {
    borderRadius: 80,
    display: 'flex',
    marginTop: 3,
    borderColor: Colors.white,
    overflow: 'hidden',
  },
})
