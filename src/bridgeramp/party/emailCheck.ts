import { requestEmailCode, verifyEmailCode } from 'src/bridgeramp/api'
import { revokePartySession } from 'src/bridgeramp/platformClient'
import { TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'

const TAG = 'bridgeramp/emailCheck'

// A verified email stays usable for the account creation this long. The
// party is created right after the code, so this only covers a slow PIN.
const VERIFIED_TTL_MS = 30 * 60 * 1000

// Emails proven with a code on this device, in memory only. The party is
// created with the wallet session and only with an email listed here: a
// typo would send the identity check and receipts to someone else, and the
// app cannot change the email afterwards.
const verifiedAt = new Map<string, number>()

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function isEmailVerified(email: string | undefined, now = Date.now()): boolean {
  if (!email) return false
  const at = verifiedAt.get(normalizeEmail(email))
  return at !== undefined && now - at < VERIFIED_TTL_MS
}

export function forgetVerifiedEmails(): void {
  verifiedAt.clear()
}

export function sendEmailCode(email: string): Promise<{ expires_at: string }> {
  return requestEmailCode(email.trim())
}

// The code opens an email session we never use: the party is made with the
// wallet session, since a party made with this one is not joined to the
// wallet. The session is closed right away.
export async function confirmEmailCode(email: string, code: string): Promise<void> {
  const session = await verifyEmailCode(email.trim(), code)
  verifiedAt.set(normalizeEmail(email), Date.now())
  revokePartySession(session.token).catch((err) => {
    Logger.warn(TAG, 'could not close the email session', err)
  })
}

export type EmailCodeProblem =
  | { kind: 'wrong' }
  | { kind: 'tooMany'; minutes: number; until: number }
  | { kind: 'dailyLimit'; retryAt: number | null }
  | { kind: 'notAllowed' }
  | { kind: 'notSent' }
  | { kind: 'other'; code: string }

function retryAtOf(err: TucopRampError): number | null {
  const raw = (err.envelope as unknown as { retry_at?: unknown }).retry_at
  const at = typeof raw === 'string' ? Date.parse(raw) : NaN
  return Number.isFinite(at) ? at : null
}

export function emailCodeProblem(err: unknown, now = Date.now()): EmailCodeProblem {
  if (!(err instanceof TucopRampError)) return { kind: 'other', code: 'network_error' }
  switch (err.code) {
    case 'invalid_code':
      return { kind: 'wrong' }
    case 'rate_limited_email':
    case 'identity_rate_limited': {
      const seconds =
        err.retryAfterSeconds && err.retryAfterSeconds > 0 ? err.retryAfterSeconds : 60
      return { kind: 'tooMany', minutes: Math.ceil(seconds / 60), until: now + seconds * 1000 }
    }
    case 'new_email_daily_limit':
      return { kind: 'dailyLimit', retryAt: retryAtOf(err) }
    case 'email_not_allowed':
    case 'email_domain_not_allowed':
      return { kind: 'notAllowed' }
    case 'email_not_sent':
    // A human check we cannot show yet: the person can only try again.
    case 'turnstile_required':
    case 'turnstile_failed':
      return { kind: 'notSent' }
    default:
      return { kind: 'other', code: err.code }
  }
}
