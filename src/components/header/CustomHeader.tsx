import React from 'react'
import { Platform, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native'
import { styles as headerStyles } from 'src/navigator/Headers'

interface Props {
  left?: React.ReactNode
  right?: React.ReactNode
  title?: React.ReactNode | string
  style?: StyleProp<ViewStyle>
  // Lay the title out between left and right instead of centering it over the
  // whole width, so a wide right cluster can never cover it on a 320pt screen.
  titleBetweenButtons?: boolean
}

function CustomHeader({ left, right, title, style, titleBetweenButtons }: Props) {
  const titleComponent =
    typeof title === 'string' ? (
      <Text
        testID="CustomHeaderTitle"
        style={headerStyles.headerTitle}
        numberOfLines={titleBetweenButtons ? 1 : undefined}
      >
        {title}
      </Text>
    ) : (
      title
    )
  if (titleBetweenButtons) {
    return (
      <View style={style ? [styles.container, style] : styles.container}>
        <View style={styles.buttonContainer}>{left}</View>
        <View style={styles.titleInRow} testID="CustomHeaderTitleInRow">
          {!!title && titleComponent}
        </View>
        <View style={styles.buttonContainer}>{right}</View>
      </View>
    )
  }
  return (
    <View style={style ? [styles.container, style] : styles.container}>
      {!!title && <View style={styles.titleContainer}>{titleComponent}</View>}
      {/* Need left element to be an empty view if not provided for right alignment to work */}
      {left ? <View style={styles.buttonContainer}>{left}</View> : <View />}
      {!!right && <View style={styles.buttonContainer}>{right}</View>}
    </View>
  )
}

export const CUSTOM_HEADER_HEIGHT = Platform.OS === 'ios' ? 44 : 56

const styles = StyleSheet.create({
  container: {
    height: CUSTOM_HEADER_HEIGHT,
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    overflow: 'hidden',
  },
  buttonContainer: {
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  titleInRow: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  titleContainer: {
    position: 'absolute',
    justifyContent: 'center',
    alignItems: 'center',
    left: 0,
    right: 0,
  },
})

export default CustomHeader
