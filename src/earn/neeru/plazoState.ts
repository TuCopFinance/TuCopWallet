import BigNumber from 'bignumber.js'
import { FLEXIBLE_CATEGORY, daysUntil } from 'src/earn/investments'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'

// Fixed terms open a free-withdrawal window of this many days once the term ends.
// Used only when the backend does not send freeUntilTs.
export const FREE_WINDOW_DAYS = 7
const DAY_SECONDS = 86400

export type PlazoPhase = 'flexible' | 'running' | 'free' | 'renewing'

export interface PlazoState {
  phase: PlazoPhase
  freeUntilTs: number
  daysToEnd: number
  daysToRenew: number
  // Free window ends within the next 24 h.
  lastDay: boolean
  // Share of the term already elapsed, 0..1 (device clock, display only).
  elapsed: number
  // Squares of the 7-day window still open before the renewal.
  windowDaysLeft: number
  renewed: boolean
  previousAmount: BigNumber | null
}

export function plazoState(position: NeeruIndividualPosition, nowSeconds: number): PlazoState {
  const freeUntilTs = position.freeUntilTs ?? position.endTs + FREE_WINDOW_DAYS * DAY_SECONDS
  const daysToEnd = daysUntil(position.endTs, nowSeconds)
  const daysToRenew = daysUntil(freeUntilTs, nowSeconds)
  const previousAmount =
    position.renewedFromPositionId && position.previousAmount
      ? new BigNumber(position.previousAmount)
      : null
  const renewed = previousAmount !== null && previousAmount.isFinite()

  const phase = phaseOf(position, nowSeconds, freeUntilTs)
  const span = position.endTs - position.startTs
  const elapsed =
    phase === 'running'
      ? span > 0
        ? Math.min(1, Math.max(0, (nowSeconds - position.startTs) / span))
        : 0
      : phase === 'flexible'
        ? 0
        : 1
  const windowDaysLeft = phase === 'free' ? Math.min(FREE_WINDOW_DAYS, daysToRenew) : 0

  return {
    phase,
    freeUntilTs,
    daysToEnd,
    daysToRenew,
    lastDay: phase === 'free' && freeUntilTs - nowSeconds <= DAY_SECONDS,
    elapsed,
    windowDaysLeft,
    renewed,
    previousAmount: renewed ? previousAmount : null,
  }
}

function phaseOf(
  position: NeeruIndividualPosition,
  nowSeconds: number,
  freeUntilTs: number
): PlazoPhase {
  if (position.category === FLEXIBLE_CATEGORY) return 'flexible'
  switch (position.status) {
    case 'active':
      return 'running'
    case 'claimable':
      return 'free'
    case 'pending':
      return 'renewing'
  }
  if (position.currentPayoutIfClosed.isEarly || nowSeconds < position.endTs) return 'running'
  return nowSeconds < freeUntilTs ? 'free' : 'renewing'
}
