import { useEffect, useState } from 'react'
import { getDeposit, getWithdrawal, listDeposits, listWithdrawals } from 'src/bridgeramp/api'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import {
  bridgeRampPartySelector,
  bridgeRampPendingPaymentSelector,
  bridgeRampSessionSelector,
} from 'src/bridgeramp/selectors'
import {
  RampHistoryItem,
  depositItems,
  mergeHistory,
  payoutItem,
  pendingPaymentItem,
} from 'src/fiatExchanges/rampHistory'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'

const TAG = 'fiatExchanges/useDirectHistory'

// Each account needs its own GET for its activity; the user normally has one
// withdrawal address per key and one deposit account per wallet.
const MAX_ACCOUNTS = 5
const SESSION_MARGIN_SECONDS = 30

export interface DirectHistoryState {
  items: RampHistoryItem[]
  status: 'off' | 'loading' | 'loaded' | 'error'
  refresh: () => void
}

// TuCOP Ramp sales (payouts of the withdrawal addresses), purchases (activity
// of the deposit key) and the payment to a key still on its way. Payments that
// already ended cannot be listed upstream, so only the pending one shows.
export function useDirectHistory(enabled: boolean): DirectHistoryState {
  const dispatch = useDispatch()
  const session = useSelector(bridgeRampSessionSelector)
  const pendingPayment = useSelector(bridgeRampPendingPaymentSelector)
  const party = useSelector(bridgeRampPartySelector)
  const [items, setItems] = useState<RampHistoryItem[]>([])
  const [status, setStatus] = useState<DirectHistoryState['status']>(enabled ? 'loading' : 'off')
  const [attempt, setAttempt] = useState(0)

  const now = Math.floor(Date.now() / 1000)
  const token = session && session.expiresAt - now > SESSION_MARGIN_SECONDS ? session.token : null

  // Opens the party session when there is none; the lists wait for it.
  useEffect(() => {
    if (enabled && !token) dispatch(fetchBridgeRampParty())
  }, [enabled, attempt])

  useEffect(() => {
    if (!enabled || !token) return
    let cancelled = false
    setStatus('loading')
    Promise.all([
      listWithdrawals(token).then((list) =>
        Promise.all(list.slice(0, MAX_ACCOUNTS).map((w) => getWithdrawal(token, w.id)))
      ),
      listDeposits(token).then((list) =>
        Promise.all(list.slice(0, MAX_ACCOUNTS).map((d) => getDeposit(token, d.id)))
      ),
    ])
      .then(([withdrawals, deposits]) => {
        if (cancelled) return
        setItems(
          mergeHistory(
            withdrawals.flatMap((w) => (w.payouts ?? []).map((p) => payoutItem(w, p))),
            deposits.flatMap(depositItems)
          )
        )
        setStatus('loaded')
      })
      .catch((err) => {
        if (cancelled) return
        if (err instanceof TucopRampError && err.code === 'party_required') {
          setItems([])
          setStatus('loaded')
          return
        }
        Logger.warn(TAG, 'Direct history failed', err)
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [enabled, token, attempt])

  // Without a session the lists never start: a wallet with no party yet has
  // nothing to show, and a failed session open is an error to retry.
  let shownStatus: DirectHistoryState['status'] = enabled ? status : 'off'
  if (enabled && !token && party.status === 'error') shownStatus = 'error'
  if (enabled && !token && party.status === 'loaded' && !party.value) shownStatus = 'loaded'

  const pending = enabled && pendingPayment ? [pendingPaymentItem(pendingPayment)] : []

  return {
    items: mergeHistory(pending, items),
    status: shownStatus,
    refresh: () => setAttempt((n) => n + 1),
  }
}
