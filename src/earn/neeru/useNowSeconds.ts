import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

const TICK_MS = 60_000

interface FocusSource {
  addListener?: (event: 'focus', callback: () => void) => () => void
}

// Device clock in seconds for countdown display. Ticks once a minute, when
// the app comes back to the foreground and when the screen regains focus, so
// a screen left open does not keep showing a state whose time has passed.
export function useNowSeconds(navigation?: FocusSource) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000))
    const timer = setInterval(tick, TICK_MS)
    const appState = AppState.addEventListener('change', (status) => {
      if (status === 'active') tick()
    })
    const unsubscribeFocus = navigation?.addListener?.('focus', tick)
    return () => {
      clearInterval(timer)
      appState.remove()
      unsubscribeFocus?.()
    }
  }, [navigation])
  return now
}
