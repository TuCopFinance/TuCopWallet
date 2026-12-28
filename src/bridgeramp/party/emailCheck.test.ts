import { requestEmailCode, verifyEmailCode } from 'src/bridgeramp/api'
import {
  confirmEmailCode,
  emailCodeProblem,
  forgetVerifiedEmails,
  isEmailVerified,
  sendEmailCode,
} from 'src/bridgeramp/party/emailCheck'
import { revokePartySession } from 'src/bridgeramp/platformClient'
import { TucopRampError } from 'src/tucopramp/types'

jest.mock('src/bridgeramp/api')
jest.mock('src/bridgeramp/platformClient')
jest.mock('src/utils/Logger')

const rampError = (httpStatus: number, code: string, extra: object = {}) =>
  new TucopRampError({
    httpStatus,
    code,
    message: code,
    envelope: { code, status: httpStatus, ...extra } as any,
    ...extra,
  })

describe('emailCheck', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    forgetVerifiedEmails()
    jest.mocked(verifyEmailCode).mockResolvedValue({
      token: 'tps_email',
      method: 'email_otp',
      expires_at: '2026-12-28T17:00:00Z',
      party_id: null,
    } as any)
    jest.mocked(revokePartySession).mockResolvedValue(undefined as any)
  })

  it('sends the code to the trimmed email', async () => {
    jest.mocked(requestEmailCode).mockResolvedValue({ expires_at: '2026-12-28T16:40:00Z' })
    await sendEmailCode('  ana@example.com ')
    expect(requestEmailCode).toHaveBeenCalledWith('ana@example.com')
  })

  it('records the email once the code is right and closes the email session', async () => {
    expect(isEmailVerified('ana@example.com')).toBe(false)
    await confirmEmailCode(' Ana@Example.com ', '493027')
    expect(verifyEmailCode).toHaveBeenCalledWith('Ana@Example.com', '493027')
    expect(isEmailVerified('ana@example.com')).toBe(true)
    expect(isEmailVerified('otra@example.com')).toBe(false)
    expect(revokePartySession).toHaveBeenCalledWith('tps_email')
  })

  it('keeps the email verified when the email session cannot be closed', async () => {
    jest.mocked(revokePartySession).mockRejectedValue(new Error('offline'))
    await confirmEmailCode('ana@example.com', '493027')
    expect(isEmailVerified('ana@example.com')).toBe(true)
  })

  it('records nothing for a wrong code', async () => {
    jest.mocked(verifyEmailCode).mockRejectedValue(rampError(401, 'invalid_code'))
    await expect(confirmEmailCode('ana@example.com', '000000')).rejects.toThrow()
    expect(isEmailVerified('ana@example.com')).toBe(false)
    expect(revokePartySession).not.toHaveBeenCalled()
  })

  it('forgets a verified email after 30 minutes', async () => {
    const start = Date.now()
    await confirmEmailCode('ana@example.com', '493027')
    expect(isEmailVerified('ana@example.com', start + 29 * 60 * 1000)).toBe(true)
    expect(isEmailVerified('ana@example.com', start + 31 * 60 * 1000)).toBe(false)
    expect(isEmailVerified(undefined)).toBe(false)
  })

  describe('emailCodeProblem', () => {
    const now = 1_000_000

    it.each([
      ['invalid_code', 401, { kind: 'wrong' }],
      ['email_not_allowed', 422, { kind: 'notAllowed' }],
      ['email_domain_not_allowed', 400, { kind: 'notAllowed' }],
      ['email_not_sent', 502, { kind: 'notSent' }],
      ['turnstile_required', 400, { kind: 'notSent' }],
      ['turnstile_failed', 403, { kind: 'notSent' }],
      ['something_new', 400, { kind: 'other', code: 'something_new' }],
    ])('maps %s', (code, status, problem) => {
      expect(emailCodeProblem(rampError(status, code), now)).toEqual(problem)
    })

    it.each(['rate_limited_email', 'identity_rate_limited'])(
      'waits the Retry-After of %s, rounded up to minutes',
      (code) => {
        expect(emailCodeProblem(rampError(429, code, { retryAfterSeconds: 61 }), now)).toEqual({
          kind: 'tooMany',
          minutes: 2,
          until: now + 61_000,
        })
      }
    )

    it('waits a minute when the refusal carries no Retry-After', () => {
      expect(emailCodeProblem(rampError(429, 'rate_limited_email'), now)).toEqual({
        kind: 'tooMany',
        minutes: 1,
        until: now + 60_000,
      })
    })

    it('reads when the daily limit ends', () => {
      expect(
        emailCodeProblem(
          rampError(429, 'new_email_daily_limit', { retry_at: '2026-12-29T00:00:00.000Z' }),
          now
        )
      ).toEqual({ kind: 'dailyLimit', retryAt: Date.parse('2026-12-29T00:00:00.000Z') })
      expect(emailCodeProblem(rampError(429, 'new_email_daily_limit'), now)).toEqual({
        kind: 'dailyLimit',
        retryAt: null,
      })
    })

    it('treats anything that is not a ramp answer as a network problem', () => {
      expect(emailCodeProblem(new Error('offline'), now)).toEqual({
        kind: 'other',
        code: 'network_error',
      })
    })
  })
})
