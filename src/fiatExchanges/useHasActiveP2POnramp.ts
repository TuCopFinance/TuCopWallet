import { useEffect } from 'react'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { checkActiveOnrampOrder } from 'src/tucopramp/saga'
import { onrampStatusSelector } from 'src/tucopramp/selectors'
import { OnrampFlowStatus } from 'src/tucopramp/slice'

// The statuses checkActiveOnrampOrder resumes: the purchase still needs the user (the proof) or
// the server.
const ACTIVE_ONRAMP_STATUSES: OnrampFlowStatus[] = [
  'awaiting-proof-upload',
  'uploading-proof',
  'awaiting-review',
  'verifying',
  'refund-owed',
]

// True when a P2P TuCOP purchase is in flight. The server check is signed, so it waits for
// `enabled` (the wallet unlocked).
export function useHasActiveP2POnramp(enabled = true) {
  const dispatch = useDispatch()
  const status = useSelector(onrampStatusSelector)

  useEffect(() => {
    if (enabled) dispatch(checkActiveOnrampOrder())
  }, [enabled])

  return ACTIVE_ONRAMP_STATUSES.includes(status)
}
