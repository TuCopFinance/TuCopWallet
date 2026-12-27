import * as React from 'react'
import { createContext, useContext } from 'react'
import { getAppLocked } from 'src/app/selectors'
import { useSelector } from 'src/redux/hooks'

const AppLockContext = createContext(false)

export function AppLockProvider({ children }: { children: React.ReactNode }) {
  const locked = useSelector(getAppLocked)
  return <AppLockContext.Provider value={locked}>{children}</AppLockContext.Provider>
}

// Native modals (RN Modal, react-native-modal) open in their own window above
// the lock, so each one hides while the app is locked and comes back as it was
// after unlock. Outside the provider (tests) it is never locked.
export function useAppLocked() {
  return useContext(AppLockContext)
}
