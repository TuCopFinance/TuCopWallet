import * as React from 'react'
import { Platform, Switch as RNSwitch, SwitchProps } from 'react-native'
import colors from 'src/styles/colors'

// The one switch of the app. Native look and size: no thumb color on iOS
// (iOS 26 draws a Liquid Glass thumb and a custom thumbTintColor breaks it).
//
// React Native 0.77 paints ios_backgroundColor as a fixed 51x31 rounded box
// behind the native switch and lays the switch out at 51x31. Since iOS 26 the
// native switch is 63x28, so that box shows as a second pill under it and the
// switch spills out of its slot. From iOS 26 the off track is left to iOS and
// the slot gets the native size; nothing is scaled.
const IOS_26_SLOT = { width: 63, height: 28 }
// Keeps the touch target at 44pt or more around a 28-31pt switch.
const HIT_SLOP = { top: 8, bottom: 8, left: 4, right: 4 }

function iosMajorVersion(): number {
  return parseInt(String(Platform.Version), 10) || 0
}

export default function Switch(props: SwitchProps) {
  if (Platform.OS === 'ios') {
    const liquidGlass = iosMajorVersion() >= 26
    return (
      <RNSwitch
        trackColor={IOS_TRACK}
        ios_backgroundColor={liquidGlass ? undefined : colors.gray2}
        hitSlop={HIT_SLOP}
        {...props}
        style={[liquidGlass ? IOS_26_SLOT : null, props.style]}
      />
    )
  }
  return (
    <RNSwitch trackColor={ANDROID_TRACK} thumbColor={colors.white} hitSlop={HIT_SLOP} {...props} />
  )
}

const IOS_TRACK = {
  true: colors.primary,
}

const ANDROID_TRACK = {
  false: colors.gray2,
  true: colors.primary,
}
