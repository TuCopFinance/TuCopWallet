import { PayloadAction, createSlice } from '@reduxjs/toolkit'
import { RawShortcutTransaction } from 'src/positions/slice'
import { REHYDRATE, RehydrateAction, getRehydratePayload } from 'src/redux/persist-helper'
import { NeeruCloseStatus, NeeruFetchStatus, NeeruIndividualPosition } from 'src/earn/neeru/types'

export interface NeeruState {
  fetchStatus: NeeruFetchStatus
  positions: NeeruIndividualPosition[]
  optimisticPositions: NeeruIndividualPosition[]
  lastSyncedBlock: number | null
  lastSyncedAt: string | null
  closeStatus: NeeruCloseStatus
  closingPositionId: string | null
  lastError: string | null
  // Pre-built fallback calldata handed back by the hooks-api when the withdraw
  // simulation reverts with LOW_POOL. Keyed by positionId. The emergency saga
  // consumes it once and clears it, so the amount-only sheet flips without a
  // second triggerShortcut round-trip. Transient (not persisted).
  pendingEmergencyFallback: Record<string, RawShortcutTransaction[]>
  // Positions this device saw close (a confirmed close or an already-closed
  // answer). The backend list can lag behind the chain, and a fallback list can
  // lag even after the main one dropped a position, so an id stays hidden while
  // any list returns it and for CLOSED_POSITION_TTL_MS after it was seen closed.
  closedPositionIds: string[]
  // When each closed id was first seen closed, in ms.
  closedPositionAt: Record<string, number>
}

export const CLOSED_POSITION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export const initialState: NeeruState = {
  fetchStatus: 'idle',
  positions: [],
  optimisticPositions: [],
  lastSyncedBlock: null,
  lastSyncedAt: null,
  closeStatus: 'idle',
  closingPositionId: null,
  lastError: null,
  pendingEmergencyFallback: {},
  closedPositionIds: [],
  closedPositionAt: {},
}

function rememberClosed(state: NeeruState, positionId: string) {
  if (!state.closedPositionIds.includes(positionId)) state.closedPositionIds.push(positionId)
  if (state.closedPositionAt[positionId] === undefined) {
    state.closedPositionAt[positionId] = Date.now()
  }
  state.positions = state.positions.filter((p) => p.positionId !== positionId)
}

const slice = createSlice({
  name: 'neeru',
  initialState,
  reducers: {
    // lastError belongs to the withdraw result (already closed, outcome unknown,
    // low pool); a list refresh must not erase or replace it.
    fetchPositionsStart: (state) => {
      state.fetchStatus = 'loading'
    },
    fetchPositionsSuccess: (
      state,
      action: PayloadAction<{
        positions: NeeruIndividualPosition[]
        lastSyncedBlock: number
        lastSyncedAt: string | null
      }>
    ) => {
      state.fetchStatus = 'success'
      const listed = new Set(action.payload.positions.map((p) => p.positionId))
      const closed = new Set(state.closedPositionIds)
      state.positions = action.payload.positions.filter((p) => !closed.has(p.positionId))
      const now = Date.now()
      const closedAt = state.closedPositionAt
      state.closedPositionIds = state.closedPositionIds.filter(
        (id) => listed.has(id) || now - (closedAt[id] ?? 0) < CLOSED_POSITION_TTL_MS
      )
      state.closedPositionAt = Object.fromEntries(
        state.closedPositionIds.map((id) => [id, closedAt[id] ?? now])
      )
      state.lastSyncedBlock = action.payload.lastSyncedBlock
      state.lastSyncedAt = action.payload.lastSyncedAt
    },
    fetchPositionsFailure: (state, _action: PayloadAction<{ error: string }>) => {
      state.fetchStatus = 'error'
    },
    closePositionStart: (state, action: PayloadAction<{ positionId: string }>) => {
      state.closeStatus = 'loading'
      state.closingPositionId = action.payload.positionId
      state.lastError = null
    },
    closePositionSuccess: (state, action: PayloadAction<{ positionId: string }>) => {
      state.closeStatus = 'success'
      state.closingPositionId = null
      rememberClosed(state, action.payload.positionId)
    },
    closePositionFailure: (state, action: PayloadAction<{ positionId: string; error: string }>) => {
      state.closeStatus = 'error'
      state.closingPositionId = null
      state.lastError = action.payload.error
    },
    markPositionClosed: (state, action: PayloadAction<{ positionId: string }>) => {
      rememberClosed(state, action.payload.positionId)
    },
    closePositionCancel: (state) => {
      state.closeStatus = 'idle'
      state.closingPositionId = null
    },
    emergencyCloseStart: (state, action: PayloadAction<{ positionId: string }>) => {
      state.closeStatus = 'loading'
      state.closingPositionId = action.payload.positionId
      state.lastError = null
    },
    addOptimisticPosition: (state, action: PayloadAction<NeeruIndividualPosition>) => {
      const incoming = action.payload
      const existingIdx = state.optimisticPositions.findIndex(
        (p) => p.depositTxHash === incoming.depositTxHash
      )
      if (existingIdx >= 0) {
        state.optimisticPositions[existingIdx] = incoming
      } else {
        state.optimisticPositions.push(incoming)
      }
    },
    removeOptimisticPosition: (state, action: PayloadAction<{ depositTxHash: string }>) => {
      state.optimisticPositions = state.optimisticPositions.filter(
        (p) => p.depositTxHash !== action.payload.depositTxHash
      )
    },
    markOptimisticPositionStale: (state, action: PayloadAction<{ depositTxHash: string }>) => {
      const target = state.optimisticPositions.find(
        (p) => p.depositTxHash === action.payload.depositTxHash
      )
      if (target) {
        target.staleOptimistic = true
      }
    },
    clearOptimisticPositions: (state) => {
      state.optimisticPositions = []
    },
    setEmergencyFallback: (
      state,
      action: PayloadAction<{ positionId: string; transactions: RawShortcutTransaction[] }>
    ) => {
      state.pendingEmergencyFallback[action.payload.positionId] = action.payload.transactions
    },
    clearEmergencyFallback: (state, action: PayloadAction<{ positionId: string }>) => {
      delete state.pendingEmergencyFallback[action.payload.positionId]
    },
  },
  extraReducers: (builder) => {
    builder.addCase(REHYDRATE, (state, action: RehydrateAction) => ({
      ...state,
      ...getRehydratePayload(action, 'neeru'),
      // Always reset transient state on app start. The backend-truth
      // `positions` array stays as-is from disk so the pre-fetch UI has
      // something to show. Optimistic entries and the pre-built emergency
      // fallback are both short-lived request/response state that would
      // reference stale calldata if kept across sessions.
      optimisticPositions: [],
      pendingEmergencyFallback: {},
      // A close cannot survive a restart (its saga is gone); a persisted
      // 'loading' would keep the withdraw screen spinning forever.
      closeStatus: 'idle',
      closingPositionId: null,
      // Stored on the device clock at receipt; an old session's value would
      // show the updating note until the first refresh lands.
      lastSyncedAt: null,
    }))
  },
})

export const {
  fetchPositionsStart,
  fetchPositionsSuccess,
  fetchPositionsFailure,
  closePositionStart,
  closePositionSuccess,
  closePositionFailure,
  closePositionCancel,
  markPositionClosed,
  emergencyCloseStart,
  addOptimisticPosition,
  removeOptimisticPosition,
  markOptimisticPositionStale,
  clearOptimisticPositions,
  setEmergencyFallback,
  clearEmergencyFallback,
} = slice.actions

export default slice.reducer
