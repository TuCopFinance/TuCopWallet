import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler } from 'react-native'

// Android back must close an open sheet, not the screen under it. BackHandler
// calls the newest listener first, so registering on open (not on mount)
// puts the sheet ahead of the screen's own handlers and of a sheet opened
// before it.
export default function useSheetBackHandler(onBack: () => void) {
  const [open, setOpen] = useState(false)
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack

  useEffect(() => {
    if (!open) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBackRef.current()
      return true
    })
    return () => subscription.remove()
  }, [open])

  return useCallback((index: number) => setOpen(index >= 0), [])
}
