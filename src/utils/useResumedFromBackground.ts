import { useEffect, useRef, useState } from 'react'
import { AppState, AppStateStatus } from 'react-native'

/** True once the app went to the background and came back while the caller was mounted. */
export function useResumedFromBackground() {
  const [resumed, setResumed] = useState(false)
  const appState = useRef<AppStateStatus>(AppState.currentState)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (appState.current === 'background' && next === 'active') {
        setResumed(true)
      }
      appState.current = next
    })
    return () => subscription.remove()
  }, [])

  return resumed
}
