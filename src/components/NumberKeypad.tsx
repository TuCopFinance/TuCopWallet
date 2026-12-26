import * as React from 'react'
import { StyleProp, StyleSheet, Text, TextStyle, useWindowDimensions, View } from 'react-native'
import { Shadow } from 'react-native-shadow-2'
import Touchable from 'src/components/Touchable'
import Backspace from 'src/icons/auth/Backspace'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'

interface Props {
  onDigitPress: (digit: number) => void
  onBackspacePress: () => void
  onDecimalPress?: () => void
  onBackspaceLongPress?: () => void
  decimalSeparator?: string
  // Tighter rows and no bottom space, so a button below fits on small phones.
  compact?: boolean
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

export default function NumberKeypad(props: Props) {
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
