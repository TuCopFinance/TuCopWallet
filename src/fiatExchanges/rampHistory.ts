import { DepositAccount, DepositEvent, Withdrawal, WithdrawalPayout } from 'src/bridgeramp/api'
import { OrderTone, describeOrderStatus } from 'src/tucopramp/orderStatus'
import { OrderSummary } from 'src/tucopramp/types'

export type RampHistoryRamp = 'direct' | 'p2p'
export type RampHistoryKind = 'buy' | 'sell' | 'pay'

// One row of "Mis ordenes": a P2P order, a payout of a TuCOP Ramp sale, a
// payment received on the user's deposit key, or the payment to a key still
// on its way.
export interface RampHistoryItem {
  id: string
  ramp: RampHistoryRamp
  kind: RampHistoryKind
  createdAt: string
  // Pesos paid in or out when known; the dollars otherwise.
  amountCop: string | null
  amountUsd: string | null
  tone: OrderTone
  labelKey: string
  labelParams?: Record<string, string>
  p2pOrderId?: string
}

const PAYOUT_VIEW: Record<string, { tone: OrderTone; label: string }> = {
  awaiting_funds: { tone: 'pending', label: 'paying' },
  funds_received: { tone: 'pending', label: 'paying' },
  payment_submitted: { tone: 'pending', label: 'paying' },
  in_review: { tone: 'pending', label: 'inReview' },
  payment_processed: { tone: 'success', label: 'paid' },
  returned: { tone: 'warning', label: 'returnedToWallet' },
  refunded: { tone: 'warning', label: 'returnedToWallet' },
  undeliverable: { tone: 'error', label: 'failed' },
  canceled: { tone: 'neutral', label: 'canceled' },
  error: { tone: 'error', label: 'failed' },
}

// Deposit activity has no payment id to tie its events together, so a row is
// a payment that arrived (funds_received) or one sent back (refund); the
// intermediate events of the same payment are not rows.
const DEPOSIT_EVENT_VIEW: Record<string, { tone: OrderTone; label: string }> = {
  funds_received: { tone: 'success', label: 'received' },
  refund: { tone: 'warning', label: 'returnedToAccount' },
}

function amountOf(money: { amount: string; asset: string } | null | undefined, asset: string) {
  return money && money.asset === asset ? money.amount : null
}

export function payoutItem(withdrawal: Withdrawal, payout: WithdrawalPayout): RampHistoryItem {
  const view = PAYOUT_VIEW[payout.status] ?? { tone: 'pending', label: 'inProgress' }
  return {
    id: `direct-sell-${payout.id}`,
    ramp: 'direct',
    kind: 'sell',
    createdAt: payout.created_at,
    amountCop: amountOf(payout.destination_amount, 'COP'),
    amountUsd: amountOf(payout.amount, 'USDC'),
    tone: view.tone,
    labelKey: `rampOrders.status.${view.label}`,
  }
}

export function depositItems(account: DepositAccount): RampHistoryItem[] {
  return (account.events ?? [])
    .filter((event) => event.type in DEPOSIT_EVENT_VIEW)
    .map((event) => depositEventItem(account, event))
}

function depositEventItem(account: DepositAccount, event: DepositEvent): RampHistoryItem {
  const view = DEPOSIT_EVENT_VIEW[event.type]
  return {
    id: `direct-buy-${account.id}-${event.id}`,
    ramp: 'direct',
    kind: 'buy',
    createdAt: event.created_at ?? account.created_at,
    amountCop: amountOf(event.amount, 'COP'),
    amountUsd: amountOf(event.amount, 'USDC'),
    tone: view.tone,
    labelKey: `rampOrders.status.${view.label}`,
  }
}

export function pendingPaymentItem(payment: {
  paymentId: string
  createdAt: number
}): RampHistoryItem {
  return {
    id: `direct-pay-${payment.paymentId}`,
    ramp: 'direct',
    kind: 'pay',
    createdAt: new Date(payment.createdAt).toISOString(),
    amountCop: null,
    amountUsd: null,
    tone: 'pending',
    labelKey: 'rampOrders.status.paying',
  }
}

export function p2pItem(order: OrderSummary): RampHistoryItem {
  const view = describeOrderStatus(order.order_type, order.status)
  return {
    id: `p2p-${order.id}`,
    ramp: 'p2p',
    kind: order.order_type === 'offramp' ? 'sell' : 'buy',
    createdAt: order.created_at,
    amountCop: String(order.gross_amount_cop),
    amountUsd: null,
    tone: view.tone,
    labelKey: view.key,
    labelParams: { status: order.status },
    p2pOrderId: order.id,
  }
}

export function mergeHistory(...lists: RampHistoryItem[][]): RampHistoryItem[] {
  return lists
    .flat()
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}
