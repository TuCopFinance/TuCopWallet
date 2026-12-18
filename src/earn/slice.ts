import { PayloadAction, createSlice } from '@reduxjs/toolkit'
import { REHYDRATE, RehydrateAction } from 'redux-persist'
import { DepositInfo, DepositSuccess, PoolInfo, WithdrawInfo } from 'src/earn/types'
import { getRehydratePayload } from 'src/redux/persist-helper'

export type Status = 'idle' | 'loading' | 'success' | 'error'
// 'pending': the deposit was broadcast but its receipt never came back, so
// the outcome is unknown and the app must not offer a blind retry.
export type DepositStatus = Status | 'pending'
// Same for a withdrawal: sent, outcome unknown.
export type WithdrawStatus = Status | 'pending'

interface State {
  depositStatus: DepositStatus
  withdrawStatus: WithdrawStatus
  poolInfoFetchStatus: Status
  poolInfo?: PoolInfo
}

const initialState: State = {
  depositStatus: 'idle',
  withdrawStatus: 'idle',
  poolInfoFetchStatus: 'idle',
}

export const slice = createSlice({
  name: 'earn',
  initialState,
  reducers: {
    depositStart: (state, action: PayloadAction<DepositInfo>) => {
      state.depositStatus = 'loading'
    },
    depositSuccess: (state, _action: PayloadAction<DepositSuccess>) => {
      state.depositStatus = 'success'
    },
    depositError: (state) => {
      state.depositStatus = 'error'
    },
    depositCancel: (state) => {
      state.depositStatus = 'idle'
    },
    depositPending: (state) => {
      state.depositStatus = 'pending'
    },
    withdrawStart: (state, action: PayloadAction<WithdrawInfo>) => {
      state.withdrawStatus = 'loading'
    },
    withdrawSuccess: (state) => {
      state.withdrawStatus = 'success'
    },
    withdrawError: (state) => {
      state.withdrawStatus = 'error'
    },
    withdrawCancel: (state) => {
      state.withdrawStatus = 'idle'
    },
    withdrawPending: (state) => {
      state.withdrawStatus = 'pending'
    },
  },
  extraReducers: (builder) => {
    builder.addCase(REHYDRATE, (state, action: RehydrateAction) => ({
      ...state,
      ...getRehydratePayload(action, 'earn'),
      depositStatus: 'idle',
      withdrawStatus: 'idle',
      poolInfoFetchStatus: 'idle',
      poolInfo: undefined,
    }))
  },
})

export const {
  depositStart,
  depositSuccess,
  depositError,
  depositCancel,
  depositPending,
  withdrawStart,
  withdrawSuccess,
  withdrawError,
  withdrawCancel,
  withdrawPending,
} = slice.actions

export default slice.reducer
