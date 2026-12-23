import {
  clearProviderRejections,
  providerRejectionReason,
  rememberProviderRejection,
  withProviderReason,
} from 'src/bridgeramp/providerRejection'

const t = ((key: string, opts?: { reason?: string }) =>
  `${key}:${opts?.reason ?? ''}`) as unknown as Parameters<typeof withProviderReason>[0]

describe('provider rejection reason', () => {
  beforeEach(clearProviderRejections)

  it('keeps the provider message of a final refusal, trimmed to 200 characters', () => {
    rememberProviderRejection({
      code: 'payment_rejected',
      provider_reason: { code: null, fields: [], message: ` ${'x'.repeat(250)} ` },
    })
    expect(providerRejectionReason('payment_rejected')).toBe('x'.repeat(200))
  })

  it('appends the reason to the screen copy, or leaves the copy as it is', () => {
    rememberProviderRejection({
      code: 'destination_invalid',
      provider_reason: { code: 'x', fields: ['account'], message: 'Account closed.' },
    })
    expect(withProviderReason(t, 'destination_invalid', 'Could not add it.')).toBe(
      'Could not add it.\nrampCommon.providerReason:Account closed.'
    )
    expect(withProviderReason(t, 'provider_rejected', 'Could not add it.')).toBe(
      'Could not add it.'
    )
  })

  it('forgets an older reason when a later refusal has none, and ignores other codes', () => {
    rememberProviderRejection({ code: 'provider_rejected', provider_reason: { message: 'Old.' } })
    rememberProviderRejection({ code: 'provider_rejected', provider_reason: { message: null } })
    rememberProviderRejection({ code: 'provider_unavailable', provider_reason: { message: 'No.' } })
    expect(providerRejectionReason('provider_rejected')).toBeNull()
    expect(providerRejectionReason('provider_unavailable')).toBeNull()
  })
})
