import React, { useState } from 'react'
import {
  LayoutChangeEvent,
  Platform,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native'
import { styles as headerStyles } from 'src/navigator/Headers'
import { TITLE_MAX_FONT_SCALE } from 'src/styles/screenSize'

interface Props {
  left?: React.ReactNode
  right?: React.ReactNode
  title?: React.ReactNode | string
  style?: StyleProp<ViewStyle>
}

// Smallest scale a title may shrink to when a very large system font leaves no
// room. The layout below is what makes titles fit; this only covers extremes.
const TITLE_MIN_FONT_SCALE = 0.75

// Title in the space between two side slots of equal width, so it stays
// centered and the buttons can never cover it. Each slot is as wide as the
// wider of the two button groups.
function CustomHeader({ left, right, title, style }: Props) {
  const [leftWidth, setLeftWidth] = useState(0)
  const [rightWidth, setRightWidth] = useState(0)
  const sideWidth = Math.max(leftWidth, rightWidth)

  const onLeftLayout = (event: LayoutChangeEvent) => setLeftWidth(event.nativeEvent.layout.width)
  const onRightLayout = (event: LayoutChangeEvent) => setRightWidth(event.nativeEvent.layout.width)

  const titleComponent =
    typeof title === 'string' ? (
      <Text
        testID="CustomHeaderTitle"
        style={[headerStyles.headerTitle, styles.titleText]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={TITLE_MIN_FONT_SCALE}
        maxFontSizeMultiplier={TITLE_MAX_FONT_SCALE}
        accessibilityRole="header"
      >
        {title}
      </Text>
    ) : (
      title
    )

  return (
    <View style={style ? [styles.container, style] : styles.container}>
      <View style={[styles.side, { width: sideWidth }]} testID="CustomHeaderLeft">
        <View
          style={[styles.sideContent, styles.leftContent]}
          onLayout={onLeftLayout}
          testID="CustomHeaderLeftContent"
        >
          {left}
        </View>
      </View>
      <View style={styles.title} testID="CustomHeaderTitleInRow">
        {!!title && titleComponent}
      </View>
      <View style={[styles.side, { width: sideWidth }]} testID="CustomHeaderRight">
        <View
          style={[styles.sideContent, styles.rightContent]}
          onLayout={onRightLayout}
          testID="CustomHeaderRightContent"
        >
          {right}
        </View>
      </View>
    </View>
  )
}

export const CUSTOM_HEADER_HEIGHT = Platform.OS === 'ios' ? 44 : 56

const styles = StyleSheet.create({
  container: {
    height: CUSTOM_HEADER_HEIGHT,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  side: {
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    // Never squeezed: the title gives up space first.
    flexShrink: 0,
  },
  // Absolute so the measured width is the buttons' own, not the slot's.
  sideContent: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
  },
  leftContent: {
    left: 0,
  },
  rightContent: {
    right: 0,
  },
  title: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  titleText: {
    maxWidth: '100%',
    // The row has a fixed height and clips. With large text a fixed line height
    // let the tail of g, j, p, q and y fall outside it on iPhone SE ("Aiustes");
    // the font's own line height always holds its descenders.
    lineHeight: undefined,
  },
})

export default CustomHeader
