import { useIsFocused } from '@react-navigation/native'
import { useEffect } from 'react'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { checkActiveOnrampOrder } from 'src/tucopramp/saga'
import { onrampStatusSelector } from 'src/tucopramp/selectors'
import { ONRAMP_OPEN_STATUSES } from 'src/tucopramp/slice'

// True when a P2P TuCOP purchase is in flight. The server check is signed, so it waits for
// `enabled` (the wallet unlocked).
export function useHasActiveP2POnramp(enabled = true) {
  const dispatch = useDispatch()
  const status = useSelector(onrampStatusSelector)

  // Asked again on each return to the screen: the order can open or end meanwhile.
  const focused = useIsFocused()
  useEffect(() => {
    if (enabled && focused) dispatch(checkActiveOnrampOrder())
  }, [enabled, focused])

  return ONRAMP_OPEN_STATUSES.includes(status)
}
