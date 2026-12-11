// The person's own limits (their level), as opposed to the integrator limits
// TuCOPRamp enforces for the whole service (integrator_limit_exceeded,
// *_limit_exceeded). The backend answers 409 client_limit_exceeded with the
// detail below, or 503 client_limits_unavailable when it cannot check.

export const CLIENT_LIMIT_EXCEEDED = 'client_limit_exceeded'
export const CLIENT_LIMITS_UNAVAILABLE = 'client_limits_unavailable'

export type ClientLimitService = 'p2p_onramp' | 'p2p_offramp' | 'pay' | 'withdraw' | 'deposit'

export type ClientLimitCurrency = 'COP' | 'USDC'

export type ClientLimitCheck =
  | 'blocked'
  | 'unavailable'
  | 'below_minimum'
  | 'above_maximum'
  | 'day'
  | 'month'
  | 'open_operations'
  | 'identity_mismatch'
  | 'service_paused'
  | 'capacity_reached'

const CHECKS: ReadonlySet<string> = new Set<ClientLimitCheck>([
  'blocked',
  'unavailable',
  'below_minimum',
  'above_maximum',
  'day',
  'month',
  'open_operations',
  'identity_mismatch',
  'service_paused',
  'capacity_reached',
])

const SERVICES: ReadonlySet<string> = new Set<ClientLimitService>([
  'p2p_onramp',
  'p2p_offramp',
  'pay',
  'withdraw',
  'deposit',
])

export interface ClientLimitError {
  check: ClientLimitCheck
  service: ClientLimitService
  currency: ClientLimitCurrency
  level: number | null
  // Decimal strings in `currency`; for open_operations `limit` is a count.
  // Null for blocked / unavailable / identity_mismatch.
  limit: string | null
  remaining: string | null
  // ISO-8601, only for day / month / service_paused / capacity_reached.
  resets_at: string | null
  // Withdraw and deposit are soft: hitting them pauses opening new deposit
  // accounts / withdrawals until paused_until. Absent from older backends.
  limit_kind?: 'hard' | 'soft'
  paused_until?: string
}

function stringOrNull(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

// Reads the 409 body. Null when it is not a client limit error or the check /
// service is one this build does not know (the caller then shows the generic
// copy for the code).
export function parseClientLimitError(body: unknown): ClientLimitError | null {
  if (!body || typeof body !== 'object') return null
  const record = body as Record<string, unknown>
  if (record.code !== CLIENT_LIMIT_EXCEEDED) return null
  const check = record.check
  const service = record.service
  if (typeof check !== 'string' || !CHECKS.has(check)) return null
  if (typeof service !== 'string' || !SERVICES.has(service)) return null
  const pausedUntil = stringOrNull(record.paused_until)
  const limitKind =
    record.limit_kind === 'soft' || record.limit_kind === 'hard' ? record.limit_kind : null
  return {
    check: check as ClientLimitCheck,
    service: service as ClientLimitService,
    currency: record.currency === 'USDC' ? 'USDC' : 'COP',
    level: typeof record.level === 'number' ? record.level : null,
    limit: stringOrNull(record.limit),
    remaining: stringOrNull(record.remaining),
    resets_at: stringOrNull(record.resets_at),
    ...(limitKind ? { limit_kind: limitKind } : {}),
    ...(pausedUntil ? { paused_until: pausedUntil } : {}),
  }
}

// The ramp slices are persisted and keep only the error code; the detail of
// the last client limit refusal per service lives here, in memory, so the
// screens can interpolate it without a state migration. After a restart the
// code alone shows the generic copy.
const lastErrors = new Map<ClientLimitService, ClientLimitError>()

export function rememberClientLimitError(body: unknown): void {
  const detail = parseClientLimitError(body)
  if (detail) {
    lastErrors.set(detail.service, detail)
  } else if ((body as { code?: unknown } | null)?.code === CLIENT_LIMIT_EXCEEDED) {
    // A refusal this build cannot read: never show an older one's numbers.
    lastErrors.clear()
  }
}

export function lastClientLimitError(service: ClientLimitService): ClientLimitError | null {
  return lastErrors.get(service) ?? null
}

export function clearClientLimitErrors(): void {
  lastErrors.clear()
}
