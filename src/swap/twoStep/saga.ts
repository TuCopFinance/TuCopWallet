import { PayloadAction } from '@reduxjs/toolkit'
import { inFlightByIdSelector } from 'src/lib/useTransactionInFlight/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { swapCancel, swapError, swapPending, swapSuccess } from 'src/swap/slice'
import { receivedFromReceipt } from 'src/swap/twoStep/receipt'
import {
  TwoStepRecord,
  twoStepFailed,
  twoStepHashSeen,
  twoStepReceived,
  twoStepRemoved,
  twoStepStep2Cleared,
  twoStepStep2Hash,
} from 'src/swap/twoStep/slice'
import Logger from 'src/utils/Logger'
import { errorNameOnly } from 'src/utils/errorNameOnly'
import { safely } from 'src/utils/safely'
import { publicClient } from 'src/viem'
import { walletAddressSelector } from 'src/web3/selectors'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { call, put, select, spawn, takeEvery } from 'typed-redux-saga'
import { Address, Hash } from 'viem'

const TAG = 'swap/twoStep/saga'

const recordSelector = (state: RootState, id: string): TwoStepRecord | undefined =>
  state.twoStepSwap.byId[id]

const allRecordsSelector = (state: RootState) => Object.values(state.twoStepSwap.byId)

function* flowHash(swapId: string) {
  const flow = yield* select(inFlightByIdSelector, `swap-${swapId}`)
  const hash = flow?.pollContext?.hash
  return typeof hash === 'string' && hash.startsWith('0x') ? (hash as Hash) : null
}

function* broadcastHash(record: TwoStepRecord) {
  if (record.step1TxHash) return record.step1TxHash as Hash
  return yield* call(flowHash, record.id)
}

function* step2Hash(record: TwoStepRecord) {
  if (record.step2TxHash) return record.step2TxHash as Hash
  if (!record.step2SwapId) return null
  return yield* call(flowHash, record.step2SwapId)
}

const step2Owner = (records: TwoStepRecord[], swapId: string) =>
  records.find((r) => r.status === 'awaiting_step2' && r.step2SwapId === swapId)

// Step 2 is settled only by its receipt: confirmed removes the record,
// reverted lets the person confirm again, unknown keeps it blocked.
export function* settleStep2(id: string, hash: Hash) {
  const network = networkIdToNetwork[networkConfig.defaultNetworkId]
  let receipt
  try {
    receipt = yield* call([publicClient[network], 'waitForTransactionReceipt'], { hash })
  } catch (error) {
    Logger.warn(TAG, 'Step 2 receipt not available yet', errorNameOnly(error))
    return
  }
  if (receipt.status === 'success') {
    yield* put(twoStepRemoved({ id }))
  } else {
    yield* put(twoStepStep2Cleared({ id }))
    reportTwoStep('step2_reverted')
  }
}

function reportTwoStep(errorCode: string, error?: unknown) {
  captureBusinessError(error instanceof Error ? error : new Error(errorCode), {
    feature: 'swap',
    provider: 'internal',
    action: 'two_step',
    errorCode,
  })
}

// Only the receipt of step 1 settles it: what arrived is read from its
// Transfer logs, never from the balance.
export function* settleStep1(id: string, hash: Hash) {
  const record = yield* select(recordSelector, id)
  if (!record || record.status !== 'step1_pending') return
  yield* put(twoStepHashSeen({ id, hash }))
  const network = networkIdToNetwork[networkConfig.defaultNetworkId]
  let receipt
  try {
    receipt = yield* call([publicClient[network], 'waitForTransactionReceipt'], { hash })
  } catch (error) {
    // Unknown outcome: stay pending and try again on the next start.
    Logger.warn(TAG, 'Step 1 receipt not available yet', errorNameOnly(error))
    return
  }
  const wallet = yield* select(walletAddressSelector)
  const amount =
    receipt.status === 'success' && wallet
      ? receivedFromReceipt(
          receipt,
          record.intermediateTokenId.split(':')[1] as Address,
          wallet as Address
        )
      : BigInt(0)
  if (amount <= BigInt(0)) {
    yield* put(twoStepFailed({ id }))
    reportTwoStep('step1_failed')
    return
  }
  yield* put(twoStepReceived({ id, hash, amount: amount.toString() }))
  navigate(Screens.SwapFinish, { id })
}

function* onSwapSuccess(action: PayloadAction<{ swapId: string; transactionHash: Hash }>) {
  const records = yield* select(allRecordsSelector)
  const finished = records.find((r) => r.step2SwapId === action.payload.swapId)
  if (finished) {
    yield* put(twoStepRemoved({ id: finished.id }))
    return
  }
  yield* call(settleStep1, action.payload.swapId, action.payload.transactionHash)
}

function* onSwapPending(action: PayloadAction<string>) {
  const owner = step2Owner(yield* select(allRecordsSelector), action.payload)
  if (owner) {
    const hash = yield* call(flowHash, action.payload)
    if (hash) yield* put(twoStepStep2Hash({ id: owner.id, hash }))
    return
  }
  const record = yield* select(recordSelector, action.payload)
  if (!record || record.status !== 'step1_pending') return
  const hash = yield* call(broadcastHash, record)
  if (hash) yield* put(twoStepHashSeen({ id: record.id, hash }))
}

// Cancelled or failed before anything was broadcast: nothing to finish.
// Broadcast and reverted: the receipt says so.
export function* onSwapStopped(action: PayloadAction<string>) {
  const owner = step2Owner(yield* select(allRecordsSelector), action.payload)
  if (owner) {
    const hash = yield* call(step2Hash, owner)
    if (hash) {
      yield* call(settleStep2, owner.id, hash)
    } else {
      yield* put(twoStepStep2Cleared({ id: owner.id }))
    }
    return
  }
  const record = yield* select(recordSelector, action.payload)
  if (!record || record.status !== 'step1_pending') return
  const hash = yield* call(broadcastHash, record)
  if (hash) {
    yield* call(settleStep1, record.id, hash)
  } else {
    yield* put(twoStepRemoved({ id: record.id }))
  }
}

// After a restart: a step 1 with a hash is settled by its receipt; one with
// no hash anywhere was never broadcast as far as the app can tell, so there
// is no step 2 to offer. Failed records hold nothing and go.
export function* resumeTwoStep() {
  const records = yield* select(allRecordsSelector)
  for (const record of records) {
    if (record.status === 'failed') {
      yield* put(twoStepRemoved({ id: record.id }))
      continue
    }
    if (record.status === 'awaiting_step2') {
      // A step 2 with no hash anywhere stays blocked: it may be on chain.
      const hash = yield* call(step2Hash, record)
      if (hash && !record.step2TxHash) yield* put(twoStepStep2Hash({ id: record.id, hash }))
      if (hash) yield* spawn(safely(settleStep2), record.id, hash)
      continue
    }
    if (record.status !== 'step1_pending') continue
    const hash = yield* call(broadcastHash, record)
    if (hash) {
      yield* spawn(safely(settleStep1), record.id, hash)
    } else {
      yield* put(twoStepFailed({ id: record.id }))
    }
  }
}

export function* twoStepSwapSaga() {
  yield* takeEvery(swapSuccess.type, safely(onSwapSuccess))
  yield* takeEvery(swapPending.type, safely(onSwapPending))
  yield* takeEvery([swapError.type, swapCancel.type], safely(onSwapStopped))
  yield* spawn(safely(resumeTwoStep))
}
