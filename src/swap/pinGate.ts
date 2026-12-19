import { PayloadAction } from '@reduxjs/toolkit'
import { swapCancel } from 'src/swap/slice'
import { SwapInfo } from 'src/swap/types'
import { withPin } from 'src/tucopramp/pinSaga'
import { call, put } from 'typed-redux-saga'

// A leg of a Dolares multi-swap: the orchestrator already asked for the PIN
// when the user confirmed, so the leg must not ask again.
export function isOrchestratedSwapLeg(info: SwapInfo) {
  return !!info.suppressSuccessNavigation && !!info.suppressStandbyDispatch
}

function* cancelSwapOnPinCancel(action: PayloadAction<SwapInfo>) {
  yield* put(swapCancel(action.payload.swapId))
}

// Asks for the PIN before a swap the user started runs; a cancelled PIN puts
// the swap back to idle and nothing is signed.
export function swapWithPin(worker: (action: PayloadAction<SwapInfo>) => any) {
  const guarded = withPin(worker, {
    reason: (action: PayloadAction<SwapInfo>) => action.payload.pinReason,
    onCancel: cancelSwapOnPinCancel,
  })
  return function* swapPinGuarded(action: PayloadAction<SwapInfo>) {
    if (isOrchestratedSwapLeg(action.payload)) {
      yield* call(worker, action)
      return
    }
    yield* call(guarded, action)
  }
}
