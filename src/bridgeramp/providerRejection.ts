import type { TFunction } from 'i18next'

// Refusals where TuCOPRamp passes on why the payments provider said no
// (provider_reason). They are final: the same request is refused again, and
// the answer is stored against its Idempotency-Key.
const REASON_CODES: ReadonlySet<string> = new Set([
  'provider_rejected',
  'payment_rejected',
  'destination_invalid',
])
const MAX_REASON_LENGTH = 200

// Same approach as clientLimitErrors: the persisted slices keep only the code,
// so the last reason per code lives in memory and is gone after a restart.
const lastReasons = new Map<string, string>()

export function rememberProviderRejection(body: unknown): void {
  if (!body || typeof body !== 'object') return
  const record = body as Record<string, unknown>
  const code = record.code
  if (typeof code !== 'string' || !REASON_CODES.has(code)) return
  const reason = record.provider_reason as Record<string, unknown> | null | undefined
  const message = typeof reason?.message === 'string' ? reason.message.trim() : ''
  if (message) {
    lastReasons.set(code, message.slice(0, MAX_REASON_LENGTH))
  } else {
    lastReasons.delete(code)
  }
}

export function providerRejectionReason(code: string | null | undefined): string | null {
  return code ? (lastReasons.get(code) ?? null) : null
}

export function withProviderReason(
  t: TFunction,
  code: string | null | undefined,
  text: string
): string {
  const reason = providerRejectionReason(code)
  return reason ? `${text}\n${t('rampCommon.providerReason', { reason })}` : text
}

export function clearProviderRejections(): void {
  lastReasons.clear()
}
