import { Payment, getPayment } from 'src/bridgeramp/pay/api'

// TuCOPRamp's request budget is shared by every user of the app, so a payment
// that already ended is read once per app run and then served from memory.
const FINAL_STATUSES: ReadonlySet<string> = new Set(['completed', 'refunded', 'failed', 'canceled'])
const finalPayments = new Map<string, Payment>()

export async function getPaymentOnce(token: string, paymentId: string): Promise<Payment> {
  const cached = finalPayments.get(paymentId)
  if (cached) return cached
  const payment = await getPayment(token, paymentId)
  if (FINAL_STATUSES.has(payment.status)) finalPayments.set(paymentId, payment)
  return payment
}

export function clearPaymentCache() {
  finalPayments.clear()
}
