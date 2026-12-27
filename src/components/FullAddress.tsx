import React from 'react'
import { StyleProp, StyleSheet, Text, TextStyle } from 'react-native'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'

interface Props {
  address: string
  // Bold first 6 and last 4 characters, the part people compare.
  emphasizeEnds?: boolean
  style?: StyleProp<TextStyle>
  // Off inside a tap-to-copy row, where text selection would take the tap.
  selectable?: boolean
  testID?: string
}

// A full 0x address on one line. It shrinks to fit instead of being cut, so
// the whole address is always visible.
export default function FullAddress({
  address,
  emphasizeEnds,
  style,
  selectable = true,
  testID,
}: Props) {
  const textProps = {
    numberOfLines: 1,
    adjustsFontSizeToFit: true,
    minimumFontScale: 0.6,
    selectable,
    testID,
  }
  if (!emphasizeEnds || address.length <= 10) {
    return (
      <Text {...textProps} style={[styles.plain, style]}>
        {address}
      </Text>
    )
  }
  return (
    <Text {...textProps} style={[styles.middle, style]}>
      <Text style={styles.end}>{address.slice(0, 6)}</Text>
      {address.slice(6, -4)}
      <Text style={styles.end}>{address.slice(-4)}</Text>
    </Text>
  )
}

const styles = StyleSheet.create({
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
