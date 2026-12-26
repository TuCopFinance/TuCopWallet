import { ProofKind } from 'src/tucopramp/api'
import { OrderDetail, P2POrderType } from 'src/tucopramp/types'

// Members TuCOPRamp added to GET /p2p/orders/{id} after the generated types
// were last regenerated. All optional: an older answer simply lacks them.
export type P2POrderDetail = OrderDetail & {
  incoming_tx_hash?: string | null
  outgoing_tx_hash?: string | null
  refund_tx_hash?: string | null
  deposit_confirmed_via?: 'monitor' | 'operator' | null
  refunded_at?: string | null
  rejected_reason?: string | null
}

export type OrderTone = 'pending' | 'success' | 'warning' | 'error' | 'neutral'

export interface OrderStatusView {
  tone: OrderTone
  // i18n key under p2pOrders.status.<type>.<status>
  key: string
  // TuCOPRamp still moves the order on its own (or an operator can): keep
  // reading it. Off-ramp CANCELLED and EXPIRED stay followed because an
  // operator can apply a late transfer and take them to DEPOSIT_CONFIRMED.
  // An on-ramp EXPIRED stays followed while it still takes a late receipt.
  followed: boolean
  // Receipt TuCOPRamp keeps for this state, opened through proof-url.
  receipt: ProofKind | null
}

const KNOWN: Record<P2POrderType, Record<string, Omit<OrderStatusView, 'key'>>> = {
  offramp: {
    AWAITING_DEPOSIT: { tone: 'pending', followed: true, receipt: null },
    DEPOSIT_CONFIRMED: { tone: 'pending', followed: true, receipt: null },
    PROCESSING: { tone: 'pending', followed: true, receipt: null },
    COMPLETED: { tone: 'success', followed: false, receipt: 'operator_outgoing' },
    REFUND_OWED: { tone: 'warning', followed: true, receipt: null },
    REFUNDED: { tone: 'neutral', followed: false, receipt: null },
    CANCELLED: { tone: 'neutral', followed: true, receipt: null },
    EXPIRED: { tone: 'neutral', followed: true, receipt: null },
  },
  onramp: {
    AWAITING_PROOF: { tone: 'pending', followed: true, receipt: null },
    AWAITING_REVIEW: { tone: 'pending', followed: true, receipt: 'user_incoming' },
    VERIFYING: { tone: 'pending', followed: true, receipt: 'user_incoming' },
    COMPLETED: { tone: 'success', followed: false, receipt: 'user_incoming' },
    REJECTED: { tone: 'error', followed: false, receipt: 'user_incoming' },
    REFUND_OWED: { tone: 'warning', followed: true, receipt: null },
    REFUNDED: { tone: 'neutral', followed: false, receipt: 'operator_refund' },
    CANCELLED: { tone: 'neutral', followed: false, receipt: null },
    EXPIRED: { tone: 'neutral', followed: false, receipt: null },
  },
}

// The ramp takes the receipt of an EXPIRED purchase for 7 days after expires_at; past that
// the upload answers late_proof_window_closed.
export const LATE_PROOF_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export function withinLateProofWindow(expiresAt: string | null | undefined, now = Date.now()) {
  const expiresMs = expiresAt ? Date.parse(expiresAt) : NaN
  return Number.isFinite(expiresMs) && now < expiresMs + LATE_PROOF_WINDOW_MS
}

// rejected_reason is operator text: shown as plain text, one paragraph, capped.
const REJECTED_REASON_MAX_CHARS = 280

export function rejectedReasonText(reason: string | null | undefined): string | null {
  const text = (reason ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > REJECTED_REASON_MAX_CHARS
    ? `${text.slice(0, REJECTED_REASON_MAX_CHARS - 3).trimEnd()}...`
    : text
}

// An unknown status is never final: TuCOPRamp asks integrators to keep
// following it.
export function describeOrderStatus(
  type: P2POrderType,
  status: string,
  expiresAt?: string | null
): OrderStatusView {
  const known = KNOWN[type]?.[status]
  if (!known) {
    return { tone: 'pending', key: `p2pOrders.status.unknown`, followed: true, receipt: null }
  }
  const view = { ...known, key: `p2pOrders.status.${type}.${status}` }
  if (type === 'onramp' && status === 'EXPIRED') {
    view.followed = withinLateProofWindow(expiresAt)
  }
  return view
}

// The user may cancel only before money moved: an off-ramp before the COPm
// left the wallet, an on-ramp before the receipt was uploaded. A rejected
// receipt puts a paid on-ramp back in AWAITING_PROOF: no cancel there.
export function canCancelOrder(order: P2POrderDetail): boolean {
  if (order.order_type === 'offramp') {
    return order.status === 'AWAITING_DEPOSIT' && !order.incoming_tx_hash
  }
  // A rejected receipt sends the order back to AWAITING_PROOF after the user paid: cancelling
  // then would read as "nothing is owed".
  return order.status === 'AWAITING_PROOF' && !order.rejected_reason
}

// The receipt to offer on the detail screen, only when TuCOPRamp lists it in
// proofs_available.
export function availableReceipt(order: P2POrderDetail): ProofKind | null {
  const { receipt } = describeOrderStatus(order.order_type, order.status)
  if (!receipt) return null
  return order.proofs_available.includes(receipt) ? receipt : null
}

// The on-chain transaction worth linking for this order, if any.
export function orderTxHash(order: P2POrderDetail): string | null {
  if (order.order_type === 'onramp') return order.outgoing_tx_hash ?? null
  if (order.status === 'REFUNDED') return order.refund_tx_hash ?? null
  return order.incoming_tx_hash ?? null
}
