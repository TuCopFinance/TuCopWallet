import { PayloadAction } from '@reduxjs/toolkit'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { checkActivation } from 'src/swap/activation/check'
import {
  ActivationFailure,
  walletActivationDone,
  walletActivationFailed,
  walletActivationStart,
} from 'src/swap/slice'
import Logger from 'src/utils/Logger'
import { errorNameOnly } from 'src/utils/errorNameOnly'
import { safely } from 'src/utils/safely'
import { signAndRelayDelegation } from 'src/swap/activation/delegateRelay'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { walletAddressSelector } from 'src/web3/selectors'
import { call, put, select, takeLatest } from 'typed-redux-saga'

const TAG = 'swap/activation/saga'

function failed(id: string, reason: ActivationFailure) {
  Logger.warn(TAG, `Activation stopped: ${reason}`)
  if (reason !== 'cancelled') {
    captureBusinessError(new Error(`activation ${reason}`), {
      feature: 'swap',
      provider: 'wri-relay',
      action: 'wallet_activation',
      errorCode: reason,
    })
  }
  return walletActivationFailed({ id, reason })
}

// Activates the wallet for one-transaction swaps, inside the person's one
// confirmation: nothing is sent by the person here, and no money moves.
export function* activateForSwap(action: PayloadAction<{ id: string }>) {
  const { id } = action.payload
  try {
    const walletAddress = yield* select(walletAddressSelector)
    if (!walletAddress) {
      yield* put(failed(id, 'no_account'))
      return
    }
    const check = yield* call(checkActivation, walletAddress)
    if (check === 'ready') {
      yield* put(walletActivationDone({ id }))
      return
    }
    if (check !== 'activate') {
      yield* put(failed(id, check === 'no_target' ? 'relay' : check))
      return
    }

    try {
      yield* call(getConnectedUnlockedAccount)
    } catch (error) {
      Logger.info(TAG, `PIN not given: ${errorNameOnly(error)}`)
      yield* put(failed(id, 'cancelled'))
      return
    }

    const activated = yield* call(signAndRelayDelegation, walletAddress)
    if (!activated) {
      yield* put(failed(id, 'relay'))
      return
    }
    yield* put(walletActivationDone({ id }))
  } catch (error) {
    Logger.warn(TAG, `Activation failed: ${errorNameOnly(error)}`)
    yield* put(failed(id, 'relay'))
  }
}

export function* walletActivationSaga() {
  yield* takeLatest(walletActivationStart.type, safely(activateForSwap))
}
