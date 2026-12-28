import { useEffect, useRef } from 'react'
import { networkConnectedSelector } from 'src/networkInfo/selectors'
import { useSelector } from 'src/redux/hooks'

// Runs `onReconnect` once each time the device goes from offline to online,
// so a screen that failed while offline loads again without a tap.
export function useOnReconnect(onReconnect: () => void) {
  const isConnected = useSelector(networkConnectedSelector)
  const wasConnected = useRef(isConnected)
  const latest = useRef(onReconnect)
  latest.current = onReconnect

  useEffect(() => {
    if (isConnected && !wasConnected.current) {
      latest.current()
    }
    wasConnected.current = isConnected
  }, [isConnected])
}
