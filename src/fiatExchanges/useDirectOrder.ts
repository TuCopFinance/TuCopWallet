import { useCallback, useEffect, useState } from 'react'
import {
  DepositAccount,
  DepositEvent,
  Withdrawal,
  WithdrawalPayout,
  getDeposit,
  getWithdrawal,
} from 'src/bridgeramp/api'
import { Payment, getPayment } from 'src/bridgeramp/pay/api'
import { fetchBridgeRampParty } from 'src/bridgeramp/saga'
import { bridgeRampPartySelector, bridgeRampSessionSelector } from 'src/bridgeramp/selectors'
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
  refresh: () => void
}

interface Loaded {
  withdrawal: Withdrawal | null
  payout: WithdrawalPayout | null
  deposit: DepositAccount | null
  event: DepositEvent | null
  payment: Payment | null
}

const EMPTY: Loaded = { withdrawal: null, payout: null, deposit: null, event: null, payment: null }

async function loadOrder(token: string, ref: DirectOrderRef): Promise<Loaded | null> {
  if (ref.kind === 'pay') {
    return { ...EMPTY, payment: await getPayment(token, ref.paymentId) }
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

// One dollar order, read fresh from GET /direct/withdrawals/{id} or
// /direct/deposits/{id} with the party session (opened here when missing).
export function useDirectOrder(ref: DirectOrderRef): DirectOrderState {
  const dispatch = useDispatch()
  const session = useSelector(bridgeRampSessionSelector)
  const party = useSelector(bridgeRampPartySelector)
  const [loaded, setLoaded] = useState<Loaded>(EMPTY)
  const [status, setStatus] = useState<DirectOrderState['status']>('loading')
  const [attempt, setAttempt] = useState(0)

  const now = Math.floor(Date.now() / 1000)
  const token = session && session.expiresAt - now > SESSION_MARGIN_SECONDS ? session.token : null
  const key = ref.kind === 'pay' ? ref.paymentId : ref.kind === 'sell' ? ref.payoutId : ref.eventId

  useEffect(() => {
    if (!token) dispatch(fetchBridgeRampParty())
  }, [attempt])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    loadOrder(token, ref)
      .then((result) => {
        if (cancelled) return
        if (!result) {
          setStatus('notFound')
          return
        }
        setLoaded(result)
        setStatus('loaded')
      })
      .catch((err) => {
        if (cancelled) return
        if (err instanceof TucopRampError && err.httpStatus === 404) {
          setStatus('notFound')
          return
        }
        Logger.warn(TAG, 'Direct order failed', err)
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [token, key, attempt])

  const refresh = useCallback(() => setAttempt((n) => n + 1), [])
  const shownStatus = !token && party.status === 'error' ? 'error' : status
  return { ...loaded, status: shownStatus, refresh }
}
