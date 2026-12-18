import { useNavigation } from '@react-navigation/native'
import React, { useLayoutEffect, useRef } from 'react'
import BackButton from 'src/components/BackButton'
import { headerWithBackButton } from 'src/navigator/Headers'
import { navigateHome } from 'src/navigator/NavigationService'
import useBackHandler from 'src/utils/useBackHandler'

// How a screen that sends money can be left, for screens registered with
// headerWithBackButton:
// - while `sending`, it cannot: Android back does nothing, the swipe gesture is
//   off and the header back button is hidden;
// - once money `moved` (or may have), back does not return to the screens that
//   prepared it (they still hold the filled-in amount): Android back and the
//   header back button run `onLeave` (home by default) and the swipe is off.
export default function useMoneyFlowLeaving({
  sending,
  moved = false,
  onLeave = navigateHome,
}: {
  sending: boolean
  moved?: boolean
  onLeave?: () => void
}) {
  const navigation = useNavigation()
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave

  useBackHandler(() => {
    if (sending) return true
    if (moved) {
      onLeaveRef.current()
      return true
    }
    return false
  }, [sending, moved])

  useLayoutEffect(() => {
    let headerLeft = headerWithBackButton.headerLeft
    if (sending) {
      headerLeft = () => null
    } else if (moved) {
      headerLeft = () => <BackButton onPress={() => onLeaveRef.current()} />
    }
    navigation.setOptions({ gestureEnabled: !sending && !moved, headerLeft })
  }, [navigation, sending, moved])
}
