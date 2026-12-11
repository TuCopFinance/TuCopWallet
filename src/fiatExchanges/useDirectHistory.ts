import { useEffect, useState } from 'react'
import { getDeposit, getWithdrawal, listDeposits, listWithdrawals } from 'src/bridgeramp/api'
import { Payment } from 'src/bridgeramp/pay/api'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import {
  bridgeRampPartySelector,
  bridgeRampPendingPaymentSelector,
  bridgeRampRecordedPaymentsSelector,
  bridgeRampSessionSelector,
} from 'src/bridgeramp/selectors'
import {
  RampHistoryItem,
  depositItems,
  mergeHistory,
  paymentItem,
  payoutItem,
  pendingPaymentItem,
} from 'src/fiatExchanges/rampHistory'
import { getPaymentOnce } from 'src/fiatExchanges/paymentCache'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'fiatExchanges/useDirectHistory'

// Each account needs its own GET for its activity; the user normally has one
// withdrawal address per key and one deposit account per wallet.
const MAX_ACCOUNTS = 5
// One GET per payment: only the most recent ones are read.
const MAX_PAYMENTS = 20
const SESSION_MARGIN_SECONDS = 30

export interface DirectHistoryState {
  items: RampHistoryItem[]
  status: 'off' | 'loading' | 'loaded' | 'error'
  refresh: () => void
}

// TuCOP Ramp sales (payouts of the withdrawal addresses), purchases (activity
// of the deposit key) and payments to keys. Payments cannot be listed
// upstream: the app records the ones it funds and reads each of them.

// A payment that cannot be read (gone, another party, network) is left out
// rather than failing the whole list.
function readPayment(token: string, paymentId: string): Promise<Payment | null> {
  return getPaymentOnce(token, paymentId).catch((err) => {
    Logger.warn(TAG, `payment ${paymentId} not read`, err)
    return null
  })
}

export function useDirectHistory(enabled: boolean): DirectHistoryState {
  const dispatch = useDispatch()
  const session = useSelector(bridgeRampSessionSelector)
  const pendingPayment = useSelector(bridgeRampPendingPaymentSelector)
  const recorded = useSelector(bridgeRampRecordedPaymentsSelector)
  const walletAddress = useSelector(walletAddressSelector)
  const party = useSelector(bridgeRampPartySelector)
  const [items, setItems] = useState<RampHistoryItem[]>([])
  const [status, setStatus] = useState<DirectHistoryState['status']>(enabled ? 'loading' : 'off')
  const [attempt, setAttempt] = useState(0)

  const now = Math.floor(Date.now() / 1000)
  const token = session && session.expiresAt - now > SESSION_MARGIN_SECONDS ? session.token : null
  const wallet = walletAddress?.toLowerCase() ?? null
  const paymentIds = (recorded ?? [])
    .filter((payment) => payment.walletAddress === wallet)
    .slice(0, MAX_PAYMENTS)
    .map((payment) => payment.paymentId)
  const paymentKey = paymentIds.join(',')
  const resumableId = pendingPayment?.paymentId ?? null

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
      Promise.all(paymentIds.map((id) => readPayment(token, id))),
    ])
      .then(([withdrawals, deposits, payments]) => {
        if (cancelled) return
        setItems(
          mergeHistory(
            withdrawals.flatMap((w) => (w.payouts ?? []).map((p) => payoutItem(w, p))),
            deposits.flatMap(depositItems),
            payments
              .filter((payment): payment is Payment => !!payment)
              .map((payment) => paymentItem(payment, payment.id === resumableId))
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
  }, [enabled, token, attempt, paymentKey, resumableId])

  // Without a session the lists never start: a wallet with no party yet has
  // nothing to show, and a failed session open is an error to retry.
  let shownStatus: DirectHistoryState['status'] = enabled ? status : 'off'
  if (enabled && !token && party.status === 'error') shownStatus = 'error'
  if (enabled && !token && party.status === 'loaded' && !party.value) shownStatus = 'loaded'

  // The pending payment shows right away; once its GET is back, that row wins.
  const pending =
    enabled &&
    pendingPayment &&
    !items.some((item) => item.id === `direct-pay-${pendingPayment.paymentId}`)
      ? [pendingPaymentItem(pendingPayment)]
      : []

  return {
    items: mergeHistory(pending, items),
    status: shownStatus,
    refresh: () => setAttempt((n) => n + 1),
  }
}
