import { useEffect, useState } from 'react'
import { ErrorEnvelope, TucopRampError } from 'src/tucopramp/types'

// 429 identity_rate_limited: our backend refused a ramp write (party create,
// P2P order, deposit, withdrawal, payment) because this person made too many
// in a row. It is never retried on its own: a retry would only extend the
// window. Until Retry-After passes every ramp write button is disabled and
// those writes are refused here without a request, so leaving a screen,
// changing the amount or an automatic start sends nothing either. The copy
// names no time of its own. The wait lives in memory only: after a restart
// the backend answers again.
export const IDENTITY_RATE_LIMITED = 'identity_rate_limited'

const LIMITED_WRITE_PATHS: readonly string[] = [
  '/p2p/onramp/orders',
  '/p2p/offramp/orders',
  '/parties',
  '/deposits',
  '/withdrawals',
  '/payments',
]

let lockedUntilMs = 0

export function isIdentityRateLimited(code: string | null | undefined): boolean {
  return code === IDENTITY_RATE_LIMITED
}

// Called by the ramp clients right before they throw.
export function rememberIdentityLimit(
  code: string,
  retryAfterSeconds: number | undefined,
  now = Date.now()
): void {
  if (!isIdentityRateLimited(code)) return
  if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds)) return
  if (retryAfterSeconds <= 0) return
  lockedUntilMs = Math.max(lockedUntilMs, now + retryAfterSeconds * 1000)
}

export function forgetIdentityLimit(): void {
  lockedUntilMs = 0
}

export function isIdentityLimitLocked(now = Date.now()): boolean {
  return now < lockedUntilMs
}

// The writes the backend counts: the create itself, never a read, a cancel or
// any other call under the same prefix.
export function isIdentityLimitedWrite(method: string, path: string): boolean {
  return method === 'POST' && LIMITED_WRITE_PATHS.includes(path)
}

// Thrown by the clients instead of sending a limited write while the wait lasts.
export function localIdentityRefusal(now = Date.now()): TucopRampError {
  return new TucopRampError({
    httpStatus: 429,
    code: IDENTITY_RATE_LIMITED,
    message: IDENTITY_RATE_LIMITED,
    retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilMs - now) / 1000)),
    envelope: { code: IDENTITY_RATE_LIMITED, status: 429 } as ErrorEnvelope,
  })
}

// True while the wait lasts, on any screen.
export function useIdentityLimitLock(): boolean {
  const [tick, setTick] = useState(0)
  const locked = isIdentityLimitLocked()
  useEffect(() => {
    if (!locked) return
    const id = setTimeout(() => setTick((n) => n + 1), lockedUntilMs - Date.now())
    return () => clearTimeout(id)
  }, [locked, tick])
  return locked
}
