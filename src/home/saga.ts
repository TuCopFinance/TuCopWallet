import { Actions as AccountActions } from 'src/account/actions'
import { multiSwapCompleted } from 'src/dollarsSpend/slice'
import { depositSuccess, withdrawSuccess } from 'src/earn/slice'
import { createFiatConnectTransferCompleted } from 'src/fiatconnect/slice'
import {
  Actions,
  cleverTapInboxMessagesReceived,
  refreshAllBalances as refreshAllBalancesAction,
  setLoading,
} from 'src/home/actions'
import { CleverTapInboxMessage, cleverTapInboxMessagesChannel } from 'src/home/cleverTapInbox'
import { fetchLocalCurrencyRateSaga } from 'src/localCurrency/saga'
import { Actions as NetworkInfoActions, setNetworkConnectivity } from 'src/networkInfo/actions'
import { networkConnectedSelector } from 'src/networkInfo/selectors'
import { fetchPositionsSaga, fetchShortcutsSaga } from 'src/positions/saga'
import { executeShortcutSuccess } from 'src/positions/slice'
import { withTimeout } from 'src/redux/sagas-helpers'
import { Actions as SendActions } from 'src/send/actions'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { swapSuccess } from 'src/swap/slice'
import { fetchTokenBalancesSaga } from 'src/tokens/saga'
import { tokenFetchErrorSelector } from 'src/tokens/selectors'
import { updateFeedFirstPage, updateTransactions } from 'src/transactions/slice'
import Logger from 'src/utils/Logger'
import { safely } from 'src/utils/safely'
import { all, call, cancelled, put, select, spawn, take, takeLeading } from 'typed-redux-saga'

const REFRESH_TIMEOUT = 15000
const TAG = 'home/saga'

export function withLoading<Fn extends (...args: any[]) => any>(fn: Fn, ...args: Parameters<Fn>) {
  return function* withLoadingGen() {
    yield* put(setLoading(true))
    try {
      const res = yield* call(fn, ...args)
      return res
    } finally {
      yield* put(setLoading(false))
    }
  }
}

export function* refreshAllBalances() {
  // Wrap the fanout so a single failing sub-saga (positions / shortcuts /
  // FX / balances) surfaces as a structured Sentry event with the specific
  // sub-fetch pinpointed via the error message. Without this the failures
  // land as silent generator crashes and only show up as symptoms
  // downstream (blank Home, stale balance card).
  try {
    yield* all([
      call(fetchTokenBalancesSaga),
      call(fetchLocalCurrencyRateSaga),
      call(fetchPositionsSaga),
      call(fetchShortcutsSaga),
    ])
  } catch (error) {
    Logger.error(TAG, 'refreshAllBalances failed', error)
    captureBusinessError(error, {
      feature: 'home',
      provider: 'internal',
      action: 'refresh_all_balances',
      errorCode: 'sub_fetch_failed',
    })
    throw error
  }
}

export function* watchRefreshBalances() {
  yield* takeLeading(
    [
      updateTransactions.type, // emitted on recieve new transactions from graphql endpoint
      updateFeedFirstPage.type, // emitted on recieve new transactions from zerion endpoint
      Actions.REFRESH_BALANCES, // emitted on manual pull to refresh and app foregrounded
      AccountActions.INITIALIZE_ACCOUNT_SUCCESS, // emitted after onboarding
      // the below actions are emitted after a successful transaction that is
      // initiated from the wallet.
      executeShortcutSuccess.type,
      depositSuccess.type,
      withdrawSuccess.type,
      SendActions.SEND_PAYMENT_SUCCESS,
      createFiatConnectTransferCompleted.type,
      swapSuccess.type,
      // 7702 atomic batch (Dolares -> Pesos) marks completion without
      // emitting per-step swapSuccess actions, so we need its own trigger
      // here for the home screen balances to refresh.
      multiSwapCompleted.type,
    ],
    safely(withLoading(withTimeout(REFRESH_TIMEOUT, refreshAllBalances)))
  )
}

// A balance fetch that failed offline keeps the offline bar up until one
// succeeds, so fetch again as soon as the connection is back. NetInfo sends
// another event once the internet answers, so a refresh that went out too
// early is tried again on it while the error is still set.
export function* refreshBalancesOnReconnect() {
  let wasConnected = yield* select(networkConnectedSelector)
  while (true) {
    const { connected } = yield* take<ReturnType<typeof setNetworkConnectivity>>(
      NetworkInfoActions.SET_CONNECTED
    )
    const balancesFailed = yield* select(tokenFetchErrorSelector)
    if (connected && (!wasConnected || balancesFailed)) {
      yield* put(refreshAllBalancesAction())
    }
    wasConnected = connected
  }
}

function* fetchCleverTapInboxMessages() {
  const channel = yield* call(cleverTapInboxMessagesChannel)

  try {
    while (true) {
      const notifications = (yield* take(channel)) as CleverTapInboxMessage[]
      yield* put(cleverTapInboxMessagesReceived(notifications))
    }
  } catch (error) {
    Logger.error(
      `${TAG}@updateCleverTapInboxMessages`,
      'Failed to update CleverTap Inbox messages',
      error
    )
  } finally {
    if (yield* cancelled()) {
      channel.close()
    }
  }
}

export function* homeSaga() {
  yield* spawn(watchRefreshBalances)
  yield* spawn(refreshBalancesOnReconnect)
  yield* spawn(fetchCleverTapInboxMessages)
}
