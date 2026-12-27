import { useEffect, useState } from 'react'
import { CopmOracleStatus, getCopmOracleStatus } from 'src/bridgeramp/mentoOracle'
import Logger from 'src/utils/Logger'

const TAG = 'bridgeramp/useBridgeRampAvailability'

// Re-check twice per oracle expiry window so a feed that comes back during
// banking hours flips the card on within a few minutes.
const BRIDGE_RAMP_AVAILABILITY_POLL_MS = 3 * 60 * 1000
export const BRIDGE_RAMP_QUIET_RETRY_MS = 5000

export type BridgeRampAvailability =
  | { state: 'checking' }
  | { state: 'available'; oracle: CopmOracleStatus }
  // The COPm oracle is stale: Mento cannot price a swap, so a Bridge Ramp
  // conversion would revert. The card stays visible but disabled.
  | { state: 'unavailable'; oracle: CopmOracleStatus }
  // The oracle could not be read at all (RPC down, offline). Treated like
  // unavailable so we never let the user start a flow we cannot price.
  | { state: 'error'; error: Error }

// A new attempt value restarts the check at once (the retry button).
export function useBridgeRampAvailability(enabled: boolean, attempt = 0): BridgeRampAvailability {
  const [availability, setAvailability] = useState<BridgeRampAvailability>({ state: 'checking' })

  useEffect(() => {
    if (!enabled) {
      return
    }
    if (attempt > 0) setAvailability({ state: 'checking' })

    // Per run: a check from an earlier run (still in its quiet wait) must not
    // write over this one's answer.
    let active = true
    let quietRetryUsed = false
    const check = async (): Promise<void> => {
      try {
        const oracle = await getCopmOracleStatus()
        if (!active) return
        setAvailability(
          oracle.fresh ? { state: 'available', oracle } : { state: 'unavailable', oracle }
        )
      } catch (error) {
        if (!active) return
        Logger.warn(TAG, 'Could not read the COPm oracle', error)
        // The first read after opening can hit a node or backend restart; one
        // quiet try later, still 'checking', before showing the error.
        if (!quietRetryUsed) {
          quietRetryUsed = true
          await new Promise((resolve) => setTimeout(resolve, BRIDGE_RAMP_QUIET_RETRY_MS))
          if (!active) return
          return check()
        }
        setAvailability({ state: 'error', error: error as Error })
      }
    }

    // check() never throws (it catches internally), but the repo rule is to
    // always attach a catch to a floating promise.
    check().catch((error) => Logger.error(TAG, 'availability check failed', error))
    const timer = setInterval(() => {
      check().catch((error) => Logger.error(TAG, 'availability check failed', error))
    }, BRIDGE_RAMP_AVAILABILITY_POLL_MS)

    return () => {
      active = false
      clearInterval(timer)
    }
  }, [enabled, attempt])

  return availability
}
