import type { TFunction } from 'i18next'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { isIdentityRateLimited } from 'src/tucopramp/identityLimit'
import { TucopRampError } from 'src/tucopramp/types'

// Refusals that come from the ramp service as a whole (a pause, our
// integrator key or limit, the end-user IP it expects from our backend), not
// from this person or this request. They hit every user and every flow at
// once, so the client reports them where the response is read and every
// screen shows the same plain message, without naming a provider.
const SERVICE_ERROR_COPY: Record<string, string> = {
  service_paused: 'rampCommon.serviceErrors.paused',
  api_key_suspended: 'rampCommon.serviceErrors.paused',
  integrator_limit_exceeded: 'rampCommon.serviceErrors.limitReached',
  // Our backend did not forward the end-user IP: nothing the user can fix.
  client_ip_required: 'rampCommon.serviceErrors.tryLater',
  // Still unknown after the retries with the same key. Tapping again reuses
  // that key (see platformClient), so the copy can say nothing runs twice.
  provider_unavailable: 'rampCommon.serviceErrors.checking',
  upstream_unavailable: 'rampCommon.serviceErrors.checking',
  // This person sent too many ramp writes in a row (see identityLimit.ts).
  // Not service-wide, but every screen shows the same copy and the flows do
  // not report it again either.
  identity_rate_limited: 'rampCommon.serviceErrors.identityLimited',
}

export function isServiceErrorCode(code: string | null | undefined): boolean {
  return !!code && code in SERVICE_ERROR_COPY
}

export function isServiceError(err: unknown): boolean {
  return err instanceof TucopRampError && isServiceErrorCode(err.code)
}

export function serviceErrorMessageKey(code: string | null | undefined): string | null {
  return code && isServiceErrorCode(code) ? SERVICE_ERROR_COPY[code] : null
}

export function serviceErrorCopy(t: TFunction, code: string | null | undefined): string | null {
  const key = serviceErrorMessageKey(code)
  return key ? t(key) : null
}

// Called by the P2P and direct clients right before they throw. The flows
// that catch the error do not report these codes again.
export function reportServiceError(
  err: TucopRampError,
  { api, method }: { api: 'p2p' | 'direct'; method: string }
): void {
  if (!isServiceErrorCode(err.code)) return
  captureBusinessError(err, {
    feature: api === 'p2p' ? 'tucopramp' : 'bridgeramp',
    provider: 'internal',
    action: isIdentityRateLimited(err.code) ? 'ramp_identity_limited' : 'ramp_service_refused',
    errorCode: err.code,
    extra: { httpStatus: err.httpStatus, method },
  })
}
