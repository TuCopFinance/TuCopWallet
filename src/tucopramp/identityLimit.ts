import { useEffect, useState } from 'react'
import { ErrorEnvelope, TucopRampError } from 'src/tucopramp/types'

// 429 identity_rate_limited: our backend refused a ramp write (party create,
// P2P order, deposit, withdrawal, payment) because this person made too many
// in a row. It is never retried on its own. The backend counts three groups
// apart, so a wait holds only the group that was refused: until its
// Retry-After passes, that group's write buttons are disabled and its writes
// are refused here without a request, so leaving a screen, changing the
// amount or an automatic start sends nothing either. The copy names no time
// of its own. The wait lives in memory only: after a restart the backend
// answers again.
export const IDENTITY_RATE_LIMITED = 'identity_rate_limited'

export type IdentityLimitGroup = 'party' | 'p2p' | 'direct'

const IDENTITY_LIMIT_GROUPS: readonly IdentityLimitGroup[] = ['party', 'p2p', 'direct']

const LIMITED_WRITE_PATHS: Readonly<Record<string, IdentityLimitGroup>> = {
  '/parties': 'party',
  '/p2p/onramp/orders': 'p2p',
  '/p2p/offramp/orders': 'p2p',
  '/deposits': 'direct',
  '/withdrawals': 'direct',
  '/payments': 'direct',
}

const lockedUntilMs: Record<IdentityLimitGroup, number> = { party: 0, p2p: 0, direct: 0 }

export function isIdentityRateLimited(code: string | null | undefined): boolean {
  return code === IDENTITY_RATE_LIMITED
}

// The group the backend counts this write in: the create itself, never a
// read, a cancel or any other call under the same prefix.
export function identityLimitGroup(method: string, path: string): IdentityLimitGroup | null {
  if (method !== 'POST') return null
  return LIMITED_WRITE_PATHS[path] ?? null
}

// The email code calls have their own counter upstream: a 429 there says
// nothing about the person's writes, so it must not hold any group.
const OWN_COUNTER_PATHS: ReadonlySet<string> = new Set([
  '/sessions/email-otp',
  '/sessions/email-otp/verify',
])

export function holdsIdentityLimit(path: string): boolean {
  return !OWN_COUNTER_PATHS.has(path)
}

// Called by the ramp clients right before they throw. A refusal on a call
// outside the three groups holds all of them: the backend gave no group.
export function rememberIdentityLimit(
  code: string,
  retryAfterSeconds: number | undefined,
  group: IdentityLimitGroup | null,
  now = Date.now()
): void {
  if (!isIdentityRateLimited(code)) return
  if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds)) return
  if (retryAfterSeconds <= 0) return
  const until = now + retryAfterSeconds * 1000
  for (const g of group ? [group] : IDENTITY_LIMIT_GROUPS) {
    lockedUntilMs[g] = Math.max(lockedUntilMs[g], until)
  }
}

export function forgetIdentityLimit(): void {
  for (const g of IDENTITY_LIMIT_GROUPS) lockedUntilMs[g] = 0
}

export function isIdentityLimitLocked(group: IdentityLimitGroup, now = Date.now()): boolean {
  return now < lockedUntilMs[group]
}

// Thrown by the clients instead of sending a limited write while its wait lasts.
export function localIdentityRefusal(group: IdentityLimitGroup, now = Date.now()): TucopRampError {
  return new TucopRampError({
    httpStatus: 429,
    code: IDENTITY_RATE_LIMITED,
    message: IDENTITY_RATE_LIMITED,
    retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilMs[group] - now) / 1000)),
    envelope: { code: IDENTITY_RATE_LIMITED, status: 429 } as ErrorEnvelope,
  })
}

// True while that group's wait lasts, on any screen.
export function useIdentityLimitLock(group: IdentityLimitGroup): boolean {
  const [tick, setTick] = useState(0)
  const locked = isIdentityLimitLocked(group)
  useEffect(() => {
    if (!locked) return
    const id = setTimeout(() => setTick((n) => n + 1), lockedUntilMs[group] - Date.now())
    return () => clearTimeout(id)
  }, [locked, tick, group])
  return locked
}
