import { ClientServiceLimits } from 'src/tucopramp/clientLimits'
import { isAmountInBounds, p2pAmountBounds } from 'src/tucopramp/formSteps'

const order = { min_order_cop: 100_000, max_order_cop: 2_000_000 }
const service = (over: Partial<ClientServiceLimits> = {}): ClientServiceLimits =>
  ({
    currency: 'COP',
    available: true,
    min_per_operation: '150000',
    max_per_operation: '500000',
    day: { limit: '1000000', used: '700000', remaining: '300000' },
    month: { limit: '2000000', used: '1800000', remaining: '200000' },
    open_operations: { limit: 1, current: 0 },
    ...over,
  }) as ClientServiceLimits

describe('p2pAmountBounds', () => {
  it('keeps the order range when no level came back', () => {
    expect(p2pAmountBounds(order, null, undefined)).toEqual({
      min: 100_000,
      max: 2_000_000,
      remaining: null,
      blocked: false,
    })
  })

  it('narrows the range by the level and takes the smaller of day and month left', () => {
    const bounds = p2pAmountBounds(order, null, service())
    expect(bounds).toEqual({ min: 150_000, max: 500_000, remaining: 200_000, blocked: false })
    expect(isAmountInBounds(200_000, bounds)).toBe(true)
    expect(isAmountInBounds(250_000, bounds)).toBe(false)
    expect(isAmountInBounds(120_000, bounds)).toBe(false)
  })

  it('does not cap by what is left when the limit is soft', () => {
    expect(p2pAmountBounds(order, null, service({ limit_kind: 'soft' })).remaining).toBeNull()
  })

  it('blocks every amount when the service is not available', () => {
    const bounds = p2pAmountBounds(order, null, service({ available: false }))
    expect(bounds.blocked).toBe(true)
    expect(isAmountInBounds(200_000, bounds)).toBe(false)
  })
})
