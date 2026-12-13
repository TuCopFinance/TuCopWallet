import { showMessage } from 'src/alert/actions'
import i18n from 'src/i18n'
import { unlockWallet } from 'src/tucopramp/unlock'
import { walletAddressSelector } from 'src/web3/selectors'
import { call, put, select } from 'typed-redux-saga'

interface PinOptions<A> {
  // Subtitle of the PIN screen ("Vas a invertir COP$100.000"). May be a saga,
  // so it can read the store. Undefined keeps the default PIN screen.
  reason?: (action: A) => any
  // Runs when the PIN is cancelled, before the notice. Use it to undo what the
  // start action already wrote to the store (a status set to 'loading').
  onCancel?: (action: A) => any
}

// Wraps a saga started by the user (quote, submit, upload, send, cancel) so
// the PIN is asked before it runs. A cancelled PIN is not an error: the saga
// never starts, the screen keeps its state and data, nothing is signed, and
// a short notice says why nothing happened. Without a wallet the saga runs
// and reports no_wallet itself.
export function withPin<A>(worker: (action: A) => any, options: PinOptions<A> = {}) {
  return function* pinGuarded(action: A) {
    const walletAddress = yield* select(walletAddressSelector)
    if (walletAddress) {
      const reason = options.reason
        ? ((yield* call(options.reason, action)) as string | undefined)
        : undefined
      const unlocked = yield* call(unlockWallet, walletAddress, reason)
      if (!unlocked) {
        if (options.onCancel) yield* call(options.onCancel, action)
        yield* put(showMessage(i18n.t('rampPin.needed')))
        return
      }
    }
    yield* call(worker, action)
  }
}
