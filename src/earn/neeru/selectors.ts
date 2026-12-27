import { createSelector } from '@reduxjs/toolkit'
import { NeeruCategoryId } from 'src/earn/neeru/constants'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { RootState } from 'src/redux/store'

const neeruSlice = (state: RootState) => state.neeru

export const neeruFetchStatusSelector = (state: RootState) => neeruSlice(state).fetchStatus
export const neeruCloseStatusSelector = (state: RootState) => neeruSlice(state).closeStatus
export const neeruClosingPositionIdSelector = (state: RootState) =>
  neeruSlice(state).closingPositionId
export const neeruLastErrorSelector = (state: RootState) => neeruSlice(state).lastError
export const neeruClosedPositionIdsSelector = (state: RootState) =>
  neeruSlice(state).closedPositionIds

// The positions list comes from an indexer; when its scan cursor stops moving
// (RPC outage) a position closed on chain can still be listed. Withdraw stays
// open (the hooks API reads the chain before anything is signed); the app only
// says the list is updating and asks again. The indexer ticks every 30 s and its
// worst measured lag is under 4 min. lastSyncedAt is stored on the device clock
// (see listSyncedAtOnDevice), so a phone clock that is off cannot trip this.
export const NEERU_LIST_STALE_MS = 5 * 60 * 1000

export function listSyncedAtOnDevice(
  lastSyncedAt: string,
  serverDateMs: number | null | undefined,
  receivedAtMs: number
): string | null {
  const syncedMs = Date.parse(lastSyncedAt)
  if (!serverDateMs || !Number.isFinite(serverDateMs) || !Number.isFinite(syncedMs)) return null
  return new Date(receivedAtMs - Math.max(0, serverDateMs - syncedMs)).toISOString()
}

export const neeruListBehindSelector = (state: RootState, nowMs: number): boolean => {
  const at = neeruSlice(state).lastSyncedAt
  if (!at) return false
  const syncedMs = Date.parse(at)
  return Number.isFinite(syncedMs) && nowMs - syncedMs > NEERU_LIST_STALE_MS
}

export const neeruEmergencyFallbackByIdSelector = (state: RootState, positionId: string) =>
  neeruSlice(state).pendingEmergencyFallback[positionId]

const neeruBackendPositionsSelector = (state: RootState) => neeruSlice(state).positions
const neeruOptimisticPositionsSelector = (state: RootState) => neeruSlice(state).optimisticPositions

// Merged view: backend positions plus optimistic entries that the
// backend has not surfaced yet, deduped by depositTxHash so a
// confirmed-from-backend deposit replaces its optimistic placeholder.
export const neeruPositionsSelector = createSelector(
  [neeruBackendPositionsSelector, neeruOptimisticPositionsSelector],
  (backend, optimistic): NeeruIndividualPosition[] => {
    if (optimistic.length === 0) return backend
    const backendTxHashes = new Set(backend.map((p) => p.depositTxHash.toLowerCase()))
    const stillPending = optimistic.filter(
      (o) => !backendTxHashes.has(o.depositTxHash.toLowerCase())
    )
    return [...backend, ...stillPending]
  }
)

// Category-indexed map. Populated lazily so a backend that adds a new
// category (Neeru extended from 4 to 6 categories on 2026-08-25) does not
// crash a wallet with hardcoded 0..3 keys. Consumers must default the read
// with `?? []` because a category with zero positions has no entry.
export const neeruPositionsByCategorySelector = createSelector(
  [neeruPositionsSelector],
  (positions): Record<NeeruCategoryId, NeeruIndividualPosition[]> => {
    const acc: Record<NeeruCategoryId, NeeruIndividualPosition[]> = {}
    for (const p of positions) {
      if (!acc[p.category]) acc[p.category] = []
      acc[p.category].push(p)
    }
    return acc
  }
)
