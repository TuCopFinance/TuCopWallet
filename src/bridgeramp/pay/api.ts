import { Address } from 'viem'
import { Destination, MoneyAmount } from 'src/bridgeramp/api'
import { PlatformFetchArgs, platformFetch } from 'src/bridgeramp/platformClient'

// Typed wrappers over TuCOPRamp Direct's pay service: send COP to someone
// else's Bre-B key, funded with the user's USDC on Celo. Shapes follow the
// public integrator docs (destinations, payments, errors). GET /rates is not
// used: the backend proxy does not forward it (it spends integrator budget),
// so the estimate comes from a quote.

type CallOpts = Pick<PlatformFetchArgs, 'baseUrl' | 'fetchImpl'>

// ---------------------------------------------------------------------------
// Third-party destination
// ---------------------------------------------------------------------------

// A new key answers 202 + pending; a key the party already registered answers
// 200 with the existing destination. owner_name is checked loosely against
// the Bre-B directory (at least two words, 5 characters).
export function createThirdPartyDestination(
  partySession: string,
  request: { breBKey: string; ownerName: string },
  idempotencyKey: string,
  opts?: CallOpts
): Promise<Destination> {
  return platformFetch<Destination>({
    ...opts,
    method: 'POST',
    path: '/destinations',
    body: {
      ownership: 'third_party',
      bre_b_key: request.breBKey,
      owner_name: request.ownerName,
    },
    partySession,
    idempotencyKey,
  })
}

export function getPayDestination(
  partySession: string,
  destinationId: string,
  opts?: CallOpts
): Promise<Destination> {
  return platformFetch<Destination>({
    ...opts,
    method: 'GET',
    path: `/destinations/${encodeURIComponent(destinationId)}`,
    partySession,
  })
}

// The payer saw the holder (name, bank, last four of the document) and says
// it is the right person. Payments need verified AND confirmed. Idempotent.
export function confirmPayDestination(
  partySession: string,
  destinationId: string,
  idempotencyKey: string,
  opts?: CallOpts
): Promise<Destination> {
  return platformFetch<Destination>({
    ...opts,
    method: 'POST',
    path: `/destinations/${encodeURIComponent(destinationId)}/confirm`,
    partySession,
    idempotencyKey,
  })
}

// ---------------------------------------------------------------------------
// Quote
// ---------------------------------------------------------------------------

export interface PayQuote {
  id: string
  product: 'pay'
  destination_id: string
  // COP that arrives at the recipient's key.
  destination_amount: MoneyAmount
  // USDC to send, fees included.
  source_amount: MoneyAmount
  fees: { tucop?: MoneyAmount; consumer?: MoneyAmount; fx_buffer?: MoneyAmount }
  total_amount?: MoneyAmount
  rate: { value: string; base: string; quote: string; source?: string; observed_at?: string }
  settlement_time?: { min_minutes: number; max_minutes: number }
  // ISO-8601. Two minutes after creation; usable for one payment.
  expires_at: string
  created_at: string
}

// The quote is asked in COP: what the recipient must receive.
export function createPayQuote(
  partySession: string,
  request: { destinationId: string; amountCop: string },
  idempotencyKey: string,
  opts?: CallOpts
): Promise<PayQuote> {
  return platformFetch<PayQuote>({
    ...opts,
    method: 'POST',
    path: '/quotes',
    body: {
      product: 'pay',
      destination_id: request.destinationId,
      destination_amount: { amount: request.amountCop, asset: 'COP' },
    },
    partySession,
    idempotencyKey,
  })
}

// USDC the user actually sends for a quote.
export function quoteUsdcToSend(quote: PayQuote): string {
  return (quote.total_amount ?? quote.source_amount).amount
}

// ---------------------------------------------------------------------------
// Payment
// ---------------------------------------------------------------------------

export type PaymentStatus =
  | 'creating'
  | 'awaiting_funds'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'refunded'
  | 'canceled'

export interface Payment {
  id: string
  product: 'pay'
  status: PaymentStatus | string
  quote_id: string
  destination_id: string
  destination_amount: MoneyAmount | null
  source_amount: MoneyAmount | null
  total_amount?: MoneyAmount | null
  deposit: {
    address: Address
    chain: string
    asset: 'USDC' | string
    token_contract: Address
    // Send exactly this. It can change while awaiting_funds, so it is read
    // from a fresh GET right before signing.
    amount: MoneyAmount
  } | null
  return_address: Address | null
  // On canceled: canceled_by_integrator, expired_unfunded, provider_canceled.
  error_code: string | null
  settlement_time?: { min_minutes: number; max_minutes: number }
  created_at: string
  updated_at: string
}

// return_address defaults to the wallet the session was opened with, which is
// where a refund lands.
export function createPayment(
  partySession: string,
  request: { quoteId: string; returnAddress?: Address },
  idempotencyKey: string,
  opts?: CallOpts
): Promise<Payment> {
  return platformFetch<Payment>({
    ...opts,
    method: 'POST',
    path: '/payments',
    body: {
      quote_id: request.quoteId,
      source_chain: 'celo',
      ...(request.returnAddress ? { return_address: request.returnAddress } : {}),
    },
    partySession,
    idempotencyKey,
  })
}

export function getPayment(
  partySession: string,
  paymentId: string,
  opts?: CallOpts
): Promise<Payment> {
  return platformFetch<Payment>({
    ...opts,
    method: 'GET',
    path: `/payments/${encodeURIComponent(paymentId)}`,
    partySession,
  })
}

// Upstream has no payments list, so our backend lists the payments it saw
// for this client: every wallet and phone of the person, newest first. It
// has no recipient key or name; GET /payments/{id} has them.
export interface ClientPayment {
  id: string
  created_at: string
  status: PaymentStatus | string
  // Null until the backend has seen a status change; rows date by created_at.
  status_at: string | null
  amount_usdc: string
  amount_cop: string | null
}

export interface ClientPaymentsPage {
  items: ClientPayment[]
  next_cursor: string | null
}

export function listClientPayments(
  partySession: string,
  page: { limit?: number; before?: string } = {},
  opts?: CallOpts
): Promise<ClientPaymentsPage> {
  const query = [
    page.limit !== undefined ? `limit=${page.limit}` : null,
    page.before ? `before=${encodeURIComponent(page.before)}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join('&')
  return platformFetch<ClientPaymentsPage>({
    ...opts,
    method: 'GET',
    path: `/client-payments${query ? `?${query}` : ''}`,
    partySession,
  })
}

// Only while awaiting_funds; used when the user backs out before sending.
export function cancelPayment(
  partySession: string,
  paymentId: string,
  idempotencyKey: string,
  opts?: CallOpts
): Promise<Payment> {
  return platformFetch<Payment>({
    ...opts,
    method: 'POST',
    path: `/payments/${encodeURIComponent(paymentId)}/cancel`,
    partySession,
    idempotencyKey,
  })
}

export type PaymentOutcome = 'pending' | 'completed' | 'refunded' | 'canceled' | 'failed'

export function paymentOutcome(payment: Pick<Payment, 'status'>): PaymentOutcome {
  switch (payment.status) {
    case 'completed':
      return 'completed'
    case 'refunded':
      return 'refunded'
    case 'canceled':
      return 'canceled'
    case 'failed':
      return 'failed'
    default:
      return 'pending'
  }
}
