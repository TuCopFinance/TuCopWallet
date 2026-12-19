import { createContext, useContext } from 'react'
import { UpdateCheckResult } from 'src/utils/appUpdateChecker'

export const AppUpdateContext = createContext<UpdateCheckResult | null>(null)

export function useAppUpdateInfo() {
  return useContext(AppUpdateContext)
}
