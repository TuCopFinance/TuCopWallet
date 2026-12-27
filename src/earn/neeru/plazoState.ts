import BigNumber from 'bignumber.js'
import { FLEXIBLE_CATEGORY, daysUntil } from 'src/earn/investments'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'

const DAY_SECONDS = 86400

export type PlazoPhase = 'flexible' | 'running' | 'free' | 'renewing'

export interface PlazoState {
  phase: PlazoPhase
  // Null when neither the position nor the catalogue gives the free window.
  freeUntilTs: number | null
  daysToEnd: number
  daysToRenew: number | null
  // Free window ends within the next 24 h.
  lastDay: boolean
  // Share of the term already elapsed, 0..1 (device clock, display only).
  elapsed: number
  // Days of the free window (rounded up), and how many are still open.
  windowDays: number | null
  windowDaysLeft: number
  renewed: boolean
  previousAmount: BigNumber | null
}

export function plazoState(
  position: NeeruIndividualPosition,
  nowSeconds: number,
  catalogueWindowSecs: number | null = null
): PlazoState {
  const freeUntilTs =
    position.freeUntilTs ??
    (catalogueWindowSecs !== null ? position.endTs + catalogueWindowSecs : null)
  const daysToEnd = daysUntil(position.endTs, nowSeconds)
  const daysToRenew = freeUntilTs !== null ? daysUntil(freeUntilTs, nowSeconds) : null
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
  const windowSecs = freeUntilTs !== null ? freeUntilTs - position.endTs : 0
  const windowDays = windowSecs > 0 ? Math.ceil(windowSecs / DAY_SECONDS) : null
  const windowDaysLeft =
    phase === 'free' && windowDays !== null && daysToRenew !== null
      ? Math.min(windowDays, daysToRenew)
      : 0

  return {
    phase,
    freeUntilTs,
    daysToEnd,
    daysToRenew,
    lastDay: phase === 'free' && freeUntilTs !== null && freeUntilTs - nowSeconds <= DAY_SECONDS,
    elapsed,
    windowDays,
    windowDaysLeft,
    renewed,
    previousAmount: renewed ? previousAmount : null,
  }
}

function phaseOf(
  position: NeeruIndividualPosition,
  nowSeconds: number,
  freeUntilTs: number | null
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
  // Without a known window the backend payout (not early) is the only truth.
  if (freeUntilTs === null) return 'free'
  return nowSeconds < freeUntilTs ? 'free' : 'renewing'
}
