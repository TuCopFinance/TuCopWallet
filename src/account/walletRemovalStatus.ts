import { ClearStoredAccountStep } from 'src/account/actions'

export type WalletRemovalResult =
  | { status: 'succeeded' }
  | { status: 'failed'; step: ClearStoredAccountStep }

type Listener = (result: WalletRemovalResult) => void

const listeners = new Set<Listener>()

/**
 * Hands the result of clearStoredAccountSaga to the removal screen. Redux state is reset by
 * CLEAR_STORED_ACCOUNT itself, so the result cannot live in a reducer.
 */
export const walletRemovalStatus = {
  subscribe(listener: Listener) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  emit(result: WalletRemovalResult) {
    listeners.forEach((listener) => listener(result))
  },
}
