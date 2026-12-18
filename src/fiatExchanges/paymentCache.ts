import { Payment, getPayment } from 'src/bridgeramp/pay/api'

// TuCOPRamp's request budget is shared by every user of the app, so a payment
// that already ended is served from memory. Entries expire after an hour
// because a completed payment can still turn into refunded.
const FINAL_STATUSES: ReadonlySet<string> = new Set(['completed', 'refunded', 'failed', 'canceled'])
export const PAYMENT_CACHE_TTL_MS = 60 * 60 * 1000
const finalPayments = new Map<string, { payment: Payment; cachedAt: number }>()

export async function getPaymentOnce(token: string, paymentId: string): Promise<Payment> {
  const cached = finalPayments.get(paymentId)
  if (cached && Date.now() - cached.cachedAt < PAYMENT_CACHE_TTL_MS) return cached.payment
  const payment = await getPayment(token, paymentId)
  if (FINAL_STATUSES.has(payment.status)) {
    finalPayments.set(paymentId, { payment, cachedAt: Date.now() })
  } else {
    finalPayments.delete(paymentId)
  }
  return payment
}

// A finished payment already read in this session, without any request.
export function getCachedPayment(paymentId: string): Payment | null {
  const cached = finalPayments.get(paymentId)
  return cached && Date.now() - cached.cachedAt < PAYMENT_CACHE_TTL_MS ? cached.payment : null
}

export function clearPaymentCache() {
  finalPayments.clear()
}
