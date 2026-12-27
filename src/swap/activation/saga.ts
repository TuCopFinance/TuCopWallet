import { PayloadAction } from '@reduxjs/toolkit'
import { RootState } from 'src/redux/reducers'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { walletCodeKind, walletConnectBlocksActivation } from 'src/swap/activation/eligibility'
import {
  ActivationFailure,
  walletActivationDone,
  walletActivationFailed,
  walletActivationStart,
} from 'src/swap/slice'
import { Network } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { errorNameOnly } from 'src/utils/errorNameOnly'
import { safely } from 'src/utils/safely'
import { publicClient } from 'src/viem'
import { signAndRelayDelegation } from 'src/wri/feeAdapterBootstrap/saga'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { walletAddressSelector } from 'src/web3/selectors'
import { call, put, select, takeLatest } from 'typed-redux-saga'
import { Address } from 'viem'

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
    const address = walletAddress as Address
    const client = publicClient[Network.Celo]

    const code = yield* call([client, client.getCode], { address })
    const kind = walletCodeKind(code)
    if (kind === 'target') {
      yield* put(walletActivationDone({ id }))
      return
    }
    // Never replace a delegation to a contract that is not ours. One to our
    // previous executor is moved to the target the same way.
    if (kind === 'other') {
      yield* put(failed(id, 'other_code'))
      return
    }

    const blocked = yield* select((state: RootState) => walletConnectBlocksActivation(state))
    if (blocked) {
      yield* put(failed(id, 'wallet_connect'))
      return
    }

    // The authorization is signed with the pending nonce and the relay wants
    // the mined one: they only match with nothing pending.
    const [pending, latest] = yield* call(() =>
      Promise.all([
        client.getTransactionCount({ address, blockTag: 'pending' }),
        client.getTransactionCount({ address, blockTag: 'latest' }),
      ])
    )
    if (pending !== latest) {
      yield* put(failed(id, 'pending_tx'))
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
