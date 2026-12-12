import { showMessage } from 'src/alert/actions'
import i18n from 'src/i18n'
import { unlockWallet } from 'src/tucopramp/unlock'
import { walletAddressSelector } from 'src/web3/selectors'
import { call, put, select } from 'typed-redux-saga'

// Wraps a saga started by the user (quote, submit, upload, send, cancel) so
// the PIN is asked before it runs. A cancelled PIN is not an error: the saga
// never starts, the screen keeps its state and data, nothing is signed, and
// a short notice says why nothing happened. Without a wallet the saga runs
// and reports no_wallet itself.
export function withPin<A>(worker: (action: A) => any) {
  return function* pinGuarded(action: A) {
    const walletAddress = yield* select(walletAddressSelector)
    if (walletAddress) {
      const unlocked = yield* call(unlockWallet, walletAddress)
      if (!unlocked) {
        yield* put(showMessage(i18n.t('rampPin.needed')))
        return
      }
    }
    yield* call(worker, action)
  }
}
