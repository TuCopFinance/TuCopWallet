import { useCallback, useEffect, useRef, useState } from 'react'
import { Address } from 'viem'
import { v4 as uuidv4 } from 'uuid'
import { CANCELLED_PIN_INPUT } from 'src/pincode/authentication'
import { useSelector } from 'src/redux/hooks'
import {
  ProofKind,
  TucopRampAuth,
  cancelOrder,
  getOrder,
  getProofUrl,
  listOrders,
} from 'src/tucopramp/api'
import { P2POrderDetail } from 'src/tucopramp/orderStatus'
import { OrderSummary, TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { getKeychainAccounts } from 'src/web3/contracts'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'tucopramp/useP2POrders'
const PAGE_SIZE = 20

function errorCode(err: unknown): string {
  return err instanceof TucopRampError ? err.code : 'unknown'
}

function useAuth() {
  const walletAddress = useSelector(walletAddressSelector)
  return useCallback(async (): Promise<TucopRampAuth> => {
    if (!walletAddress) throw new TucopRampError(noWalletInit)
    return {
      walletAddress: walletAddress as Address,
      keychainAccounts: await getKeychainAccounts(),
    }
  }, [walletAddress])
}

const noWalletInit = {
  httpStatus: 0,
  code: 'no_wallet',
  message: 'no wallet address',
  envelope: { code: 'no_wallet' },
}

export interface P2POrderListState {
  orders: OrderSummary[]
  // 'locked': the list is signed and the PIN was not given.
  status: 'loading' | 'loaded' | 'error' | 'locked'
  errorCode: string | null
  hasMore: boolean
  loadingMore: boolean
  refresh: () => void
  loadMore: () => void
}

// The orders this wallet manages, newest first (GET /p2p/orders is scoped to
// the signing wallet upstream). Every page is signed, so nothing is fetched
// until canSign is true (null: the PIN is still being asked).
export function useP2POrderList(canSign: boolean | null = true): P2POrderListState {
  const resolveAuth = useAuth()
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [status, setStatus] = useState<P2POrderListState['status']>('loading')
  const [code, setCode] = useState<string | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const generation = useRef(0)

  const refresh = useCallback(() => {
    const run = ++generation.current
    setCode(null)
    if (canSign !== true) {
      setStatus(canSign === false ? 'locked' : 'loading')
      return
    }
    setStatus('loading')
    resolveAuth()
      .then((auth) => listOrders(auth, { limit: PAGE_SIZE }))
      .then((page) => {
        if (run !== generation.current) return
        setOrders(page.orders)
        setCursor(page.next_cursor)
        setStatus('loaded')
      })
      .catch((err) => {
        if (run !== generation.current) return
        if (err === CANCELLED_PIN_INPUT) {
          setStatus('locked')
          return
        }
        Logger.warn(TAG, 'listOrders failed', err)
        setCode(errorCode(err))
        setStatus('error')
      })
  }, [resolveAuth, canSign])

  const loadMore = useCallback(() => {
    if (!cursor || loadingMore || canSign !== true) return
    const run = generation.current
    setLoadingMore(true)
    resolveAuth()
      .then((auth) => listOrders(auth, { limit: PAGE_SIZE, cursor }))
      .then((page) => {
        if (run !== generation.current) return
        setOrders((prev) => [
          ...prev,
          ...page.orders.filter((o) => !prev.some((p) => p.id === o.id)),
        ])
        setCursor(page.next_cursor)
      })
      .catch((err) => Logger.warn(TAG, 'listOrders (next page) failed', err))
      .finally(() => setLoadingMore(false))
  }, [cursor, loadingMore, resolveAuth, canSign])

  useEffect(refresh, [refresh])

  return { orders, status, errorCode: code, hasMore: !!cursor, loadingMore, refresh, loadMore }
}

export interface P2POrderState {
  order: P2POrderDetail | null
  status: 'loading' | 'loaded' | 'error'
  errorCode: string | null
  refresh: () => void
  cancel: () => Promise<void>
  cancelling: boolean
  cancelErrorCode: string | null
  openReceipt: (kind: ProofKind) => Promise<string | null>
}

export function useP2POrder(orderId: string): P2POrderState {
  const resolveAuth = useAuth()
  const [order, setOrder] = useState<P2POrderDetail | null>(null)
  const [status, setStatus] = useState<P2POrderState['status']>('loading')
  const [code, setCode] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelErrorCode, setCancelErrorCode] = useState<string | null>(null)

  const refresh = useCallback(() => {
    setCode(null)
    resolveAuth()
      .then((auth) => getOrder(auth, orderId))
      .then((detail) => {
        setOrder(detail as P2POrderDetail)
        setStatus('loaded')
      })
      .catch((err) => {
        Logger.warn(TAG, `getOrder ${orderId} failed`, err)
        setCode(errorCode(err))
        setStatus((prev) => (prev === 'loaded' ? prev : 'error'))
      })
  }, [orderId, resolveAuth])

  useEffect(refresh, [refresh])

  const cancel = useCallback(async () => {
    setCancelling(true)
    setCancelErrorCode(null)
    try {
      const auth = await resolveAuth()
      await cancelOrder(auth, orderId, uuidv4())
    } catch (err) {
      Logger.warn(TAG, `cancelOrder ${orderId} failed`, err)
      setCancelErrorCode(errorCode(err))
    } finally {
      setCancelling(false)
      refresh()
    }
  }, [orderId, resolveAuth, refresh])

  // The URL is short-lived and signed: fetch it right before opening it,
  // never store it.
  const openReceipt = useCallback(
    async (kind: ProofKind) => {
      try {
        const auth = await resolveAuth()
        const { url } = await getProofUrl(auth, orderId, kind)
        return url
      } catch (err) {
        Logger.warn(TAG, `getProofUrl ${orderId} ${kind} failed`, err)
        return null
      }
    },
    [orderId, resolveAuth]
  )

  return {
    order,
    status,
    errorCode: code,
    refresh,
    cancel,
    cancelling,
    cancelErrorCode,
    openReceipt,
  }
}
