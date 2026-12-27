import * as React from 'react'
import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { getAppLocked } from 'src/app/selectors'
import { useSelector } from 'src/redux/hooks'

const AppLockContext = createContext(false)
const ForceUpgradeReporter = createContext<(shown: boolean) => void>(() => undefined)

export function AppLockProvider({ children }: { children: React.ReactNode }) {
  const appLocked = useSelector(getAppLocked)
  const [forceUpgradeShown, setForceUpgradeShown] = useState(false)
  // A forced update wins over the lock: it may be the fix for a lock or PIN
  // bug, so the person must always reach its button.
  const locked = appLocked && !forceUpgradeShown
  return (
    <ForceUpgradeReporter.Provider value={setForceUpgradeShown}>
      <AppLockContext.Provider value={locked}>{children}</AppLockContext.Provider>
    </ForceUpgradeReporter.Provider>
  )
}

// Native modals (RN Modal, react-native-modal) open in their own window above
// the lock, so each one hides while the app is locked and comes back as it was
// after unlock. Outside the provider (tests) it is never locked.
export function useAppLocked() {
  return useContext(AppLockContext)
}

// Layout effect so that when the forced update goes away the lock is back
// before the first frame of a wallet screen is painted.
export function useReportForceUpgrade(shown: boolean) {
  const report = useContext(ForceUpgradeReporter)
  useLayoutEffect(() => {
    report(shown)
    return () => report(false)
  }, [shown, report])
}
