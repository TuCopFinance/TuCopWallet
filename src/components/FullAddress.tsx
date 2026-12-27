import React, { useState } from 'react'
import {
  LayoutChangeEvent,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  useWindowDimensions,
  View,
} from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { BODY_MAX_FONT_SCALE } from 'src/styles/screenSize'

interface Props {
  address: string
  // Bold first 6 and last 4 characters, the part people compare.
  emphasizeEnds?: boolean
  style?: StyleProp<TextStyle>
  // Off inside a tap-to-copy row, where text selection would take the tap.
  selectable?: boolean
  testID?: string
}

// Average advance of a 0x address in the app font, as a share of the font size: a full
// address measures about 0.54 em per character, and the bold ends push it up a little.
// Rounded up so the line never overflows.
export const HEX_CHAR_WIDTH_EM = 0.57

// Font size that fits the whole address in one line of the given width, never above
// the style's size times the phone's text scale (capped like body text).
export function fitAddressFontSize(
  charCount: number,
  width: number,
  baseSize: number,
  fontScale: number
) {
  const wanted = baseSize * Math.min(fontScale, BODY_MAX_FONT_SCALE)
  if (width <= 0 || charCount <= 0) return wanted
  return Math.min(wanted, Math.floor((width / (charCount * HEX_CHAR_WIDTH_EM)) * 10) / 10)
}

// A full 0x address on one line. Its size is worked out from the available width on
// both platforms, so the whole address is always visible, at any text size.
export default function FullAddress({
  address,
  emphasizeEnds,
  style,
  selectable = true,
  testID,
}: Props) {
  const { fontScale } = useWindowDimensions()
  const [width, setWidth] = useState(0)
  const emphasize = !!emphasizeEnds && address.length > 10
  const baseStyle = StyleSheet.flatten([emphasize ? styles.middle : styles.plain, style])
  const baseSize = baseStyle.fontSize ?? 14
  const fontSize = fitAddressFontSize(address.length, width, baseSize, fontScale)
  const sized = { fontSize, lineHeight: Math.ceil(fontSize * 1.4) }
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)

  const textProps = {
    numberOfLines: 1,
    // The size above already includes the phone's text scale.
    allowFontScaling: false,
    adjustsFontSizeToFit: true,
    minimumFontScale: 0.6,
    selectable,
    testID,
  }
  return (
    <View onLayout={onLayout} style={styles.box} testID={testID ? `${testID}/Box` : undefined}>
      {emphasize ? (
        <Text {...textProps} style={[baseStyle, sized]}>
          <Text allowFontScaling={false} style={[styles.end, sized]}>
            {address.slice(0, 6)}
          </Text>
          {address.slice(6, -4)}
          <Text allowFontScaling={false} style={[styles.end, sized]}>
            {address.slice(-4)}
          </Text>
        </Text>
      ) : (
        <Text {...textProps} style={[baseStyle, sized]}>
          {address}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    alignSelf: 'stretch',
  },
  plain: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  middle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
  },
  end: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
})
