import { parseUsdcRange, setLiveUsdcRanges, UsdcRange, UsdcService } from 'src/bridgeramp/limits'
import { platformFetch } from 'src/bridgeramp/platformClient'
import Logger from 'src/utils/Logger'

const TAG = 'bridgeramp/directOpLimits'
const FRESH_MS = 5 * 60 * 1000
const SERVICES: UsdcService[] = ['withdraw', 'deposit', 'pay']

interface UsdcMoney {
  amount: string
  asset: string
}

// GET /api/tucopramp/direct-op-limits
export interface DirectOpLimitsResponse {
  tier: string
  pay?: { minimum_per_operation: UsdcMoney; maximum_per_operation: UsdcMoney }
  withdraw?: { minimum_per_operation: UsdcMoney; maximum_per_operation: UsdcMoney }
  deposit?: { minimum_per_operation: UsdcMoney; maximum_per_operation: UsdcMoney }
}

export function readDirectOpRanges(
  body: DirectOpLimitsResponse | null | undefined
): Partial<Record<UsdcService, UsdcRange>> {
  const out: Partial<Record<UsdcService, UsdcRange>> = {}
  for (const service of SERVICES) {
    const entry = body?.[service]
    if (entry?.minimum_per_operation?.asset !== 'USDC') continue
    if (entry.maximum_per_operation?.asset !== 'USDC') continue
    const range = parseUsdcRange(
      entry.minimum_per_operation.amount,
      entry.maximum_per_operation.amount
    )
    if (range) out[service] = range
  }
  return out
}

let fetchedAt = 0
let inFlight: Promise<void> | null = null

export function _resetDirectOpLimitsForTests(): void {
  fetchedAt = 0
  inFlight = null
  setLiveUsdcRanges({})
}

// Reads the ramp's per-operation amounts for our tier. On any failure the
// current values stay (config or last-resort) and the ramp's own answer to the
// operation decides.
export function refreshDirectOpLimits(partySession: string, now = Date.now()): Promise<void> {
  if (inFlight) return inFlight
  if (fetchedAt && now - fetchedAt < FRESH_MS) return Promise.resolve()
  inFlight = platformFetch<DirectOpLimitsResponse>({
    method: 'GET',
    path: '/direct-op-limits',
    partySession,
  })
    .then((body) => {
      fetchedAt = now
      setLiveUsdcRanges(readDirectOpRanges(body))
    })
    .catch((err) => {
      Logger.warn(TAG, 'direct op limits fetch failed, keeping current ranges', err)
    })
    .finally(() => {
      inFlight = null
    })
  return inFlight
}
