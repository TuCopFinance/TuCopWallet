import { useRef } from 'react'
import { EarnTabType } from 'src/earn/types'
import { navigate, navigateClearingStack, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import useBackHandler from 'src/utils/useBackHandler'

// Mis inversiones with the flow's screens removed from the stack, so back
// cannot return to an amount or review screen that would send the money again.
export function goToMyInvestments() {
  popToScreen(Screens.EarnHome)
  navigate(Screens.EarnHome, { activeEarnTab: EarnTabType.MyPools })
}

// Actividad, also with the flow's screens removed.
export function goToActivity() {
  navigateClearingStack(Screens.TabNavigator, { initialScreen: Screens.TabActivity })
}

// Android back on a screen that shows a money result in place. The result
// views have no header back and the caller turns off the swipe gesture, so
// hardware back is the only other way out. While the send runs it does
// nothing; once money moved (or may have) it runs `onLeave` instead of
// returning to the review. Returns `leave` for the screen's Done button.
export function useResultBackGuard({
  inProgress,
  finished,
  onLeave,
}: {
  inProgress: boolean
  finished: boolean
  onLeave: () => void
}) {
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave
  const leave = () => onLeaveRef.current()

  useBackHandler(() => {
    if (inProgress) return true
    if (finished) {
      leave()
      return true
    }
    return false
  }, [inProgress, finished])

  return leave
}
