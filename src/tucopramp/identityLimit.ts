import { useEffect, useState } from 'react'

// 429 identity_rate_limited: our backend refused a ramp write (party create,
// P2P order, deposit, withdrawal, payment) because this person made too many
// in a row. It is never retried on its own: a retry would only extend the
// window. Retry-After keeps the button that sends it again disabled, and the
// copy names no time of its own.
export const IDENTITY_RATE_LIMITED = 'identity_rate_limited'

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

// True while the screen shows identity_rate_limited and its Retry-After has
// not passed. Without a Retry-After nothing is locked.
export function useIdentityLimitLock(code: string | null | undefined): boolean {
  const active = isIdentityRateLimited(code)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) return
    const waitMs = lockedUntilMs - Date.now()
    if (waitMs <= 0) return
    const id = setTimeout(() => setTick((n) => n + 1), waitMs)
    return () => clearTimeout(id)
  }, [active, tick])
  return active && Date.now() < lockedUntilMs
}
