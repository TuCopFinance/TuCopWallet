import { DepositAccount, DepositEvent, Withdrawal, WithdrawalPayout } from 'src/bridgeramp/api'
import { ClientPayment, Payment } from 'src/bridgeramp/pay/api'
import { OrderTone, describeOrderStatus } from 'src/tucopramp/orderStatus'
import { OrderSummary } from 'src/tucopramp/types'

export type RampHistoryRamp = 'direct' | 'p2p'
export type RampHistoryKind = 'buy' | 'sell' | 'pay'

// What a dollar order row opens: a payout of a withdrawal address (sale) or
// one activity line of the deposit account (purchase).
export type DirectOrderRef =
  | { kind: 'sell'; withdrawalId: string; payoutId: string }
  | { kind: 'buy'; depositId: string; eventId: string }
  | { kind: 'pay'; paymentId: string }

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
  directRef?: DirectOrderRef
  // A P2P buy still waiting for its payment and proof: the order's expires_at.
  payBy?: string
}

export interface OrderView {
  tone: OrderTone
  label: string
}

const PAYOUT_VIEW: Record<string, OrderView> = {
  processing: { tone: 'pending', label: 'paying' },
  completed: { tone: 'success', label: 'paid' },
  failed: { tone: 'error', label: 'failed' },
  // Older names, for payouts stored before the API renamed them.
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
const DEPOSIT_EVENT_VIEW: Record<string, OrderView> = {
  funds_received: { tone: 'success', label: 'received' },
  refund: { tone: 'warning', label: 'returnedToAccount' },
}

const PAYMENT_VIEW: Record<string, OrderView> = {
  creating: { tone: 'pending', label: 'paying' },
  awaiting_funds: { tone: 'pending', label: 'paying' },
  processing: { tone: 'pending', label: 'paying' },
  completed: { tone: 'success', label: 'paid' },
  refunded: { tone: 'warning', label: 'returnedToWallet' },
  failed: { tone: 'error', label: 'failed' },
  canceled: { tone: 'neutral', label: 'canceled' },
}

export function paymentView(status: string): OrderView {
  return PAYMENT_VIEW[status] ?? { tone: 'pending', label: 'inProgress' }
}

export function payoutView(status: string): OrderView {
  return PAYOUT_VIEW[status] ?? { tone: 'pending', label: 'inProgress' }
}

// Only the lines that are rows (see DEPOSIT_EVENT_VIEW) have a view.
export function depositEventView(type: string): OrderView | null {
  return DEPOSIT_EVENT_VIEW[type] ?? null
}

export function amountOf(
  money: { amount: string; asset: string } | null | undefined,
  asset: string
): string | null {
  return money && money.asset === asset ? money.amount : null
}

export function payoutItem(withdrawal: Withdrawal, payout: WithdrawalPayout): RampHistoryItem {
  const view = payoutView(payout.status)
  return {
    id: `direct-sell-${payout.id}`,
    ramp: 'direct',
    kind: 'sell',
    createdAt: payout.created_at,
    amountCop: amountOf(payout.destination_amount, 'COP'),
    amountUsd: amountOf(payout.amount, 'USDC'),
    tone: view.tone,
    labelKey: `rampOrders.status.${view.label}`,
    directRef: { kind: 'sell', withdrawalId: withdrawal.id, payoutId: payout.id },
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
    directRef: { kind: 'buy', depositId: account.id, eventId: event.id },
  }
}

// A payment on its way names the key it goes to when this phone knows it: the
// key is someone else's, never "your key".
function payLabel(view: OrderView, keyMasked?: string) {
  if (view.label !== 'paying') return { labelKey: `rampOrders.status.${view.label}` }
  return keyMasked
    ? { labelKey: 'rampOrders.status.payingTo', labelParams: { key: keyMasked } }
    : { labelKey: 'rampOrders.status.payingPayment' }
}

// A payment to a key read back with GET /payments/{id}. The one still being
// tracked by the pay screen has no detail ref: its row resumes that screen.
export function paymentItem(
  payment: Payment,
  resumable = false,
  keyMasked?: string
): RampHistoryItem {
  const view = paymentView(payment.status)
  return {
    id: `direct-pay-${payment.id}`,
    ramp: 'direct',
    kind: 'pay',
    createdAt: payment.created_at,
    amountCop: amountOf(payment.destination_amount, 'COP'),
    amountUsd: amountOf(payment.total_amount ?? payment.source_amount, 'USDC'),
    tone: view.tone,
    ...payLabel(view, keyMasked),
    ...(resumable ? {} : { directRef: { kind: 'pay' as const, paymentId: payment.id } }),
  }
}

export function clientPaymentItem(
  payment: ClientPayment,
  resumable = false,
  keyMasked?: string
): RampHistoryItem {
  const view = paymentView(payment.status)
  return {
    id: `direct-pay-${payment.id}`,
    ramp: 'direct',
    kind: 'pay',
    createdAt: payment.created_at,
    amountCop: payment.amount_cop,
    amountUsd: payment.amount_usdc,
    tone: view.tone,
    ...payLabel(view, keyMasked),
    ...(resumable ? {} : { directRef: { kind: 'pay' as const, paymentId: payment.id } }),
  }
}

export function pendingPaymentItem(
  payment: {
    paymentId: string
    createdAt: number
    usdc?: string
  },
  keyMasked?: string
): RampHistoryItem {
  return {
    id: `direct-pay-${payment.paymentId}`,
    ramp: 'direct',
    kind: 'pay',
    createdAt: new Date(payment.createdAt).toISOString(),
    amountCop: null,
    amountUsd: payment.usdc ?? null,
    tone: 'pending',
    ...payLabel({ tone: 'pending', label: 'paying' }, keyMasked),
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
    ...(order.order_type === 'onramp' && order.status === 'AWAITING_PROOF' && order.expires_at
      ? { payBy: order.expires_at }
      : {}),
  }
}

export type OrderGroup = 'inProgress' | 'finished'

export type OrderListEntry =
  | { type: 'header'; group: OrderGroup }
  | { type: 'item'; item: RampHistoryItem }
  | { type: 'more'; group: OrderGroup }

export const ORDER_GROUP_PREVIEW = 5

// "En curso" first, then "Terminadas", each cut to a few rows until opened.
export function groupOrders(
  items: RampHistoryItem[],
  expanded: Partial<Record<OrderGroup, boolean>> = {}
): OrderListEntry[] {
  const groups: Record<OrderGroup, RampHistoryItem[]> = {
    inProgress: items.filter((item) => item.tone === 'pending'),
    finished: items.filter((item) => item.tone !== 'pending'),
  }
  const entries: OrderListEntry[] = []
  for (const group of ['inProgress', 'finished'] as const) {
    const list = groups[group]
    if (list.length === 0) continue
    entries.push({ type: 'header', group })
    const shown = expanded[group] ? list : list.slice(0, ORDER_GROUP_PREVIEW)
    shown.forEach((item) => entries.push({ type: 'item', item }))
    if (list.length > shown.length) entries.push({ type: 'more', group })
  }
  return entries
}

export function mergeHistory(...lists: RampHistoryItem[][]): RampHistoryItem[] {
  return lists
    .flat()
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}
