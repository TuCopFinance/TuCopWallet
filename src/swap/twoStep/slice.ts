import { createSlice, PayloadAction } from '@reduxjs/toolkit'

// A purchase of Pesos that goes through Dolares in two transactions. The
// record is written before step 1 is signed, so a restart never loses track
// of Dolares that are waiting for step 2, and never signs step 1 again.
export type TwoStepStatus =
  // Step 1 signed or about to be; only its receipt settles it.
  | 'step1_pending'
  // Step 1 confirmed with Dolares received; step 2 waits for the person.
  | 'awaiting_step2'
  // Step 1 failed or delivered nothing readable: there is no step 2.
  | 'failed'

export interface TwoStepNextLeg {
  // Signed by the backend, ties step 2 to step 1. Kept only here: never
  // logged and never sent to error reporting.
  token: string
  // Base units of the intermediate token.
  maxSellAmount: string
  expiresAt: string
  // Base units of the final token, as quoted with step 1.
  expectedBuyAmount: string
}

export interface TwoStepRecord {
  // The step-1 swapId.
  id: string
  sellTokenId: string
  // Whole units of the sell token.
  sellAmount: string
  intermediateTokenId: string
  finalTokenId: string
  nextLeg: TwoStepNextLeg
  status: TwoStepStatus
  step1TxHash?: string
  // Base units of the intermediate token that step 1's receipt delivered.
  receivedAmount?: string
  // The swap the person confirmed for step 2, once they did. While set,
  // step 2 is never offered again: only its receipt, or proof it never went
  // out, clears it.
  step2SwapId?: string
  step2TxHash?: string
  createdAt: number
}

export interface State {
  byId: Record<string, TwoStepRecord>
}

export const initialState: State = { byId: {} }

const slice = createSlice({
  name: 'twoStepSwap',
  initialState,
  reducers: {
    twoStepStarted(state, action: PayloadAction<Omit<TwoStepRecord, 'status'>>) {
      state.byId[action.payload.id] = { ...action.payload, status: 'step1_pending' }
    },
    twoStepHashSeen(state, action: PayloadAction<{ id: string; hash: string }>) {
      const record = state.byId[action.payload.id]
      if (record && record.status === 'step1_pending') record.step1TxHash = action.payload.hash
    },
    twoStepReceived(state, action: PayloadAction<{ id: string; hash: string; amount: string }>) {
      const record = state.byId[action.payload.id]
      if (!record || record.status !== 'step1_pending') return
      record.step1TxHash = action.payload.hash
      record.receivedAmount = action.payload.amount
      record.status = 'awaiting_step2'
    },
    twoStepFailed(state, action: PayloadAction<{ id: string }>) {
      const record = state.byId[action.payload.id]
      if (record && record.status === 'step1_pending') record.status = 'failed'
    },
    twoStepStep2Started(state, action: PayloadAction<{ id: string; swapId: string }>) {
      const record = state.byId[action.payload.id]
      if (record && record.status === 'awaiting_step2' && !record.step2SwapId) {
        record.step2SwapId = action.payload.swapId
      }
    },
    twoStepStep2Hash(state, action: PayloadAction<{ id: string; hash: string }>) {
      const record = state.byId[action.payload.id]
      if (record && record.step2SwapId) record.step2TxHash = action.payload.hash
    },
    // Step 2 never left the phone, or its receipt says it reverted: the
    // Dolares are still there and step 2 can be confirmed again.
    twoStepStep2Cleared(state, action: PayloadAction<{ id: string }>) {
      const record = state.byId[action.payload.id]
      if (record && record.status === 'awaiting_step2') {
        delete record.step2SwapId
        delete record.step2TxHash
      }
    },
    // Step 2 confirmed, the person removed it, or the Dolares were used
    // elsewhere. Moves no money.
    twoStepRemoved(state, action: PayloadAction<{ id: string }>) {
      delete state.byId[action.payload.id]
    },
  },
})

export const {
  twoStepStarted,
  twoStepHashSeen,
  twoStepReceived,
  twoStepFailed,
  twoStepStep2Started,
  twoStepStep2Hash,
  twoStepStep2Cleared,
  twoStepRemoved,
} = slice.actions

export default slice.reducer
