import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DepositAccount,
  DepositEvent,
  Destination,
  Withdrawal,
  WithdrawalPayout,
  getDeposit,
  getWithdrawal,
} from 'src/bridgeramp/api'
import { Payment, getPayDestination } from 'src/bridgeramp/pay/api'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import { bridgeRampPartySelector, bridgeRampSessionSelector } from 'src/bridgeramp/selectors'
import { getPaymentOnce } from 'src/fiatExchanges/paymentCache'
import { DirectOrderRef } from 'src/fiatExchanges/rampHistory'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'

const TAG = 'fiatExchanges/useDirectOrder'
const SESSION_MARGIN_SECONDS = 30

export interface DirectOrderState {
  status: 'loading' | 'loaded' | 'notFound' | 'error'
  withdrawal: Withdrawal | null
  payout: WithdrawalPayout | null
  deposit: DepositAccount | null
  event: DepositEvent | null
  payment: Payment | null
  // Who a payment went to; null when it could not be read.
  destination: Destination | null
  // Failed reads in a row (the poll backs off on them) and finished reads.
  failures: number
  loads: number
  // Reads the order again (poll).
  refresh: () => void
  // The person asked to try again: may also reopen the party session.
  retry: () => void
}

interface Loaded {
  withdrawal: Withdrawal | null
  payout: WithdrawalPayout | null
  deposit: DepositAccount | null
  event: DepositEvent | null
  payment: Payment | null
  destination: Destination | null
}

const EMPTY: Loaded = {
  withdrawal: null,
  payout: null,
  deposit: null,
  event: null,
  payment: null,
  destination: null,
}

// The recipient only adds a line to the detail: a failed read leaves it out.
function readDestination(token: string, destinationId: string): Promise<Destination | null> {
  return getPayDestination(token, destinationId).catch((err) => {
    Logger.warn(TAG, 'payment destination not read', err)
    return null
  })
}

async function loadOrder(token: string, ref: DirectOrderRef): Promise<Loaded | null> {
  if (ref.kind === 'pay') {
    const payment = await getPaymentOnce(token, ref.paymentId)
    const destination = payment?.destination_id
      ? await readDestination(token, payment.destination_id)
      : null
    return { ...EMPTY, payment, destination }
  }
  if (ref.kind === 'sell') {
    const withdrawal = await getWithdrawal(token, ref.withdrawalId)
    const payout = (withdrawal.payouts ?? []).find((p) => p.id === ref.payoutId) ?? null
    return payout ? { ...EMPTY, withdrawal, payout } : null
  }
  const deposit = await getDeposit(token, ref.depositId)
  const event = (deposit.events ?? []).find((e) => e.id === ref.eventId) ?? null
  return event ? { ...EMPTY, deposit, event } : null
}

// One dollar order, read fresh from GET /direct/withdrawals/{id},
// /direct/deposits/{id} or /direct/payments/{id} with the party session.
export function useDirectOrder(ref: DirectOrderRef): DirectOrderState {
  const dispatch = useDispatch()
  const session = useSelector(bridgeRampSessionSelector)
  const party = useSelector(bridgeRampPartySelector)
  const [loaded, setLoaded] = useState<Loaded>(EMPTY)
  const [status, setStatus] = useState<DirectOrderState['status']>('loading')
  const [attempt, setAttempt] = useState(0)
  const [failures, setFailures] = useState(0)
  const [loads, setLoads] = useState(0)
  const partyRequested = useRef(false)
  const hadToken = useRef(false)

  const now = Math.floor(Date.now() / 1000)
  const token = session && session.expiresAt - now > SESSION_MARGIN_SECONDS ? session.token : null
  const key = ref.kind === 'pay' ? ref.paymentId : ref.kind === 'sell' ? ref.payoutId : ref.eventId

  // Opening the session signs with the wallet: once on entry, once more when
  // a session that worked expires, and otherwise only on an explicit retry,
  // never on the poll.
  useEffect(() => {
    if (token) {
      hadToken.current = true
      return
    }
    if (hadToken.current) {
      hadToken.current = false
      partyRequested.current = false
    }
    if (partyRequested.current || party.status === 'loading') return
    partyRequested.current = true
    dispatch(fetchBridgeRampParty())
  }, [token, attempt, party.status])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    const done = () => setLoads((n) => n + 1)
    loadOrder(token, ref)
      .then((result) => {
        if (cancelled) return
        setFailures(0)
        if (!result) {
          setStatus('notFound')
        } else {
          setLoaded(result)
          setStatus('loaded')
        }
        done()
      })
      .catch((err) => {
        if (cancelled) return
        if (err instanceof TucopRampError && err.httpStatus === 404) {
          setFailures(0)
          setStatus('notFound')
        } else {
          Logger.warn(TAG, 'Direct order failed', err)
          setFailures((n) => n + 1)
          setStatus('error')
        }
        done()
      })
    return () => {
      cancelled = true
    }
  }, [token, key, attempt])

  const refresh = useCallback(() => setAttempt((n) => n + 1), [])
  const retry = useCallback(() => {
    partyRequested.current = false
    setAttempt((n) => n + 1)
  }, [])
  const shownStatus = !token && party.status === 'error' ? 'error' : status
  return { ...loaded, status: shownStatus, failures, loads, refresh, retry }
}
