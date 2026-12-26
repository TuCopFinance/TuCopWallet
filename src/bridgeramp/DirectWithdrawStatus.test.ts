import type { TFunction } from 'i18next'
import { directWithdrawTimeline } from 'src/bridgeramp/DirectWithdrawStatus'

const t = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key) as unknown as TFunction

const base = {
  t,
  sent: 'US$100.00',
  keyMasked: '@ju***ez',
  window: { min_minutes: 15, max_minutes: 30 },
  receive: 'COP$390,000',
}

describe('directWithdrawTimeline', () => {
  it('waits for TuCOP to receive the money before paying', () => {
    const steps = directWithdrawTimeline({ ...base, currency: 'dollars', payoutStatus: null })
    expect(steps.map((s) => s.state)).toEqual(['done', 'current', 'pending', 'pending'])
    expect(steps[0].title).toContain('US$100.00')
    expect(steps[1].title).toBe('rampWithdraw.tl.receivedDirect')
    expect(steps[2].title).toContain('@ju***ez')
    expect(steps[2].subtitle).toContain('rampWithdraw.review.window')
    expect(steps[3].subtitle).toContain('COP$390,000')
  })

  it('marks paying as current once the funds are at TuCOP', () => {
    for (const payoutStatus of ['processing', 'funds_received', 'payment_submitted'] as const) {
      const steps = directWithdrawTimeline({ ...base, currency: 'pesos', payoutStatus })
      expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'current', 'pending'])
      expect(steps[1].title).toBe('rampWithdraw.tl.receivedDirect')
    }
  })

  it('falls back to generic labels without key, window or amount', () => {
    const steps = directWithdrawTimeline({
      ...base,
      currency: 'pesos',
      payoutStatus: 'awaiting_funds',
      keyMasked: null,
      window: null,
      receive: null,
    })
    expect(steps[1].state).toBe('current')
    expect(steps[2].title).toBe('rampOrders.status.paying')
    expect(steps[2].subtitle).toBeNull()
    expect(steps[3].subtitle).toBeNull()
  })
})
