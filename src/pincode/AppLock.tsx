import { NavigationState, PartialState, StackActions } from '@react-navigation/native'
import * as React from 'react'
import { useEffect } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { navigationRef } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import PincodeLock from 'src/pincode/PincodeLock'
import { useAppLocked } from 'src/pincode/appLockContext'

// On iOS these screens are presented as native modals, which sit above the whole
// React root view and so above the lock. They are closed when the app locks:
// leaving the PIN screen cancels whatever it was asked for, never confirms it.
const IOS_MODAL_SCREENS: string[] = [
  Screens.PincodeEnter,
  Screens.RegulatoryTerms,
  Screens.LanguageModal,
  Screens.SelectCountry,
  Screens.SendConfirmationModal,
]

type AnyState = NavigationState | PartialState<NavigationState>

function findModalStack(state: AnyState | undefined): { key: string; count: number } | null {
  if (!state?.routes) return null
  const routes = state.routes
  if (state.key && routes.some((r) => IOS_MODAL_SCREENS.includes(r.name))) {
    let count = 0
    for (let i = routes.length - 1; i > 0 && IOS_MODAL_SCREENS.includes(routes[i].name); i--) {
      count++
    }
    if (count > 0) return { key: state.key, count }
  }
  for (const route of routes) {
    const found = findModalStack(route.state as AnyState | undefined)
    if (found) return found
  }
  return null
}

export function closeIosModalScreens() {
  if (Platform.OS !== 'ios' || !navigationRef.isReady()) return
  const found = findModalStack(navigationRef.getRootState())
  if (found) {
    navigationRef.dispatch({ ...StackActions.pop(found.count), target: found.key })
  }
}

// Drawn after the bottom sheet host so no sheet, toast or error sheet shows or
// takes taps over the PIN screen.
export function AppLockOverlay() {
  const locked = useAppLocked()
  useEffect(() => {
    if (locked) closeIosModalScreens()
  }, [locked])
  if (!locked) return null
  return (
    <View style={styles.locked} accessibilityViewIsModal testID="AppLockOverlay">
      <PincodeLock />
    </View>
  )
}

// Keeps screen readers out of what is behind the lock.
export function HiddenWhileLocked({ children }: { children: React.ReactNode }) {
  const locked = useAppLocked()
  return (
    <View
      style={styles.fill}
      importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={locked}
    >
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  locked: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
    elevation: 1000,
  },
})
