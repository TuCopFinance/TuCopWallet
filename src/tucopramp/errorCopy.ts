import { serviceErrorMessageKey } from 'src/tucopramp/serviceErrors'

// Maps a TuCOPRamp error code to its i18n key under `tucopramp.errors`.
// Codes without dedicated copy fall back to `errors.unknown` at the call
// site (t(key, { defaultValue })). Every 5xx shares one generic message.
export function errorMessageKey(code: string | null): string {
  if (!code) return 'tucopramp.errors.unknown'
  const serviceKey = serviceErrorMessageKey(code)
  if (serviceKey) return serviceKey
  if (/^http_5\d\d$/.test(code)) return 'tucopramp.errors.http_5xx'
  return `tucopramp.errors.${code}`
}

// The server never sends a bare `rate_limited`: every 429 names its bucket
// (rate_limited_ip / _consumer / _wallet / _api_key).
export function isRateLimitedCode(code: string | null | undefined): boolean {
  return !!code && code.startsWith('rate_limited')
}

// 409 person_limit_exceeded: the order does not exist and the same order is
// refused again until the next day, so its screen offers no retry.
export function isPersonLimitCode(code: string | null | undefined): boolean {
  return code === 'person_limit_exceeded'
}
