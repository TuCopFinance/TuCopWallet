import { RootState } from 'src/redux/store'
import type { State as DollarsSpendState } from 'src/dollarsSpend/slice'
import type { SpendStep } from 'src/dollarsSpend/types'

export const inFlightSelector = (state: RootState) => state.dollarsSpend.inFlight

export const multiSwapPendingSelector = (state: RootState) =>
  !!state.dollarsSpend.inFlight?.legStatuses?.some((leg) => leg.status === 'submitted')

export const hasInFlightSelector = (state: RootState) => state.dollarsSpend.inFlight !== null

export const inFlightProgressSelector = (state: RootState) => {
  const inFlight = state.dollarsSpend.inFlight
  if (!inFlight) return null
  return {
    completed: inFlight.completedSteps,
    total: inFlight.plannedSteps.length,
    failedAtIndex: inFlight.failedAtIndex,
  }
}

export function stepsLeftToRetry(
  inFlight: NonNullable<DollarsSpendState['inFlight']>
): SpendStep[] {
  return inFlight.plannedSteps.filter((_step, index) => {
    const status = inFlight.legStatuses?.[index]?.status
    // A submitted leg may still land: retrying it could spend twice.
    return status !== 'succeeded' && status !== 'submitted'
  })
}
