import { NativeStackHeaderProps } from '@react-navigation/native-stack'
import React from 'react'
import { StyleSheet, View, ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import CustomHeader, { CUSTOM_HEADER_HEIGHT } from 'src/components/header/CustomHeader'
import Colors from 'src/styles/colors'
import { Layout } from 'src/styles/layout'

// Height of the header StackHeader draws on a card screen. useHeaderHeight is
// not usable with a custom header: native-stack also listens to the hidden
// native header's height event, which reports 0 on iOS after the JS header
// was measured, so screens under a transparent header ended up under the
// status bar.
export function useStackHeaderHeight() {
  const insets = useSafeAreaInsets()
  return insets.top + CUSTOM_HEADER_HEIGHT
}

// iOS 26 draws native stack header buttons inside a glass bubble with its own
// shadow and uses the system title weight, so screens with a native header
// looked different from screens that draw CustomHeader themselves. Every
// stack header goes through CustomHeader instead.
export default function StackHeader({ options, back, route }: NativeStackHeaderProps) {
  const insets = useSafeAreaInsets()
  const canGoBack = !!back
  const headerTitle = options.headerTitle
  const fallbackTitle = options.title ?? ''
  const title =
    typeof headerTitle === 'function'
      ? headerTitle({ children: fallbackTitle, tintColor: options.headerTintColor })
      : (headerTitle ?? fallbackTitle)
  const left = options.headerLeft?.({ canGoBack, tintColor: options.headerTintColor })
  const right = options.headerRight?.({ canGoBack, tintColor: options.headerTintColor })
  // Modals and sheets already start below the status bar.
  const isModal = !!options.presentation && options.presentation !== 'card'
  const transparent = !!options.headerTransparent
  // A screen turns this on once its content scrolls under the header.
  const hairline = options.headerShadowVisible === true
  // Only the bottom gap is taken from headerStyle (Inicio gives its logo room).
  const paddingBottom = StyleSheet.flatten(
    options.headerStyle as ViewStyle | undefined
  )?.paddingBottom

  return (
    <View
      style={[
        transparent ? styles.transparent : styles.container,
        { paddingTop: isModal ? 0 : insets.top },
        paddingBottom !== undefined && { paddingBottom },
        hairline && styles.hairline,
      ]}
      testID={`StackHeader/${route.name}`}
    >
      <CustomHeader style={styles.row} left={left} right={right} title={title} />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: Colors.white,
  },
  // native-stack already floats a transparent header over the screen and
  // measures it for useHeaderHeight, so this stays in flow.
  transparent: {
    backgroundColor: 'transparent',
  },
  row: {
    paddingHorizontal: Layout.screenMargin,
  },
  hairline: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
})
