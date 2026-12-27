import { useIsFocused } from '@react-navigation/native'
import { useEffect } from 'react'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { checkActiveOfframpOrder } from 'src/tucopramp/saga'
import {
  offrampActiveCheckStatusSelector,
  offrampActiveOrderIdSelector,
  offrampStatusSelector,
} from 'src/tucopramp/selectors'
import { OfframpFlowStatus } from 'src/tucopramp/slice'

// Local off-ramp statuses that mean a TuCOP Ramp P2P withdrawal is still
// moving (same buckets checkActiveOfframpOrder treats as active).
const ACTIVE_OFFRAMP_STATUSES: OfframpFlowStatus[] = [
  'awaiting-deposit',
  'deposit-confirmed',
  'processing',
]

// True when the user has a TuCOP Ramp P2P withdrawal in flight, either known
// locally or reported by the server through checkActiveOfframpOrder. The
// server check is signed, so it waits for `enabled` (the wallet unlocked).
export function useHasActiveP2POfframp(enabled = true) {
  const dispatch = useDispatch()
  const activeCheckStatus = useSelector(offrampActiveCheckStatusSelector)
  const activeOrderId = useSelector(offrampActiveOrderIdSelector)
  const offrampStatus = useSelector(offrampStatusSelector)

  // Asked again on each return to the screen: the order can open or end meanwhile.
  const focused = useIsFocused()
  useEffect(() => {
    if (enabled && focused) dispatch(checkActiveOfframpOrder())
  }, [enabled, focused])

  return (
    (activeCheckStatus === 'done' && !!activeOrderId) ||
    ACTIVE_OFFRAMP_STATUSES.includes(offrampStatus)
  )
}
