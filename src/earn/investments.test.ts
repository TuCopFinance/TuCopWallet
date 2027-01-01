import BigNumber from 'bignumber.js'
import {
  daysUntil,
  estimateEarnings,
  formatRate,
  isPesosTermPool,
  nextExit,
  positionBreakdown,
  positionValue,
  sumPositions,
  pesosTermOrder,
  termLabel,
  termDays,
  termRateEa,
  usdToCop,
} from 'src/earn/investments'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { mockEarnPositions } from 'test/values'

const p = (overrides: Partial<NeeruIndividualPosition>) =>
  ({ amount: '100', accruedInterest: '5', category: 1, endTs: 1000, ...overrides }) as any

describe('investments', () => {
  it('identifies Pesos term pools by app', () => {
    expect(isPesosTermPool({ ...mockEarnPositions[0], appId: 'neeru-vaults' })).toBe(true)
    expect(isPesosTermPool(mockEarnPositions[0])).toBe(false)
  })

  it('labels known terms with their key and unknown ones with the pool title', () => {
    const t = jest.fn((key: string) => key) as any
    expect(termLabel(t, 0)).toBe('neeruVaults.categories.flexible')
    expect(
      termLabel(t, 99, { ...mockEarnPositions[0], displayProps: { title: 'Nuevo' } } as any)
    ).toBe('Nuevo')
  })

  it('names a term with no text of its own by its days in the catalogue', () => {
    const t = jest.fn((key: string, opts?: { count: number }) =>
      opts ? `${key}:${opts.count}` : key
    ) as any
    const pool = { ...mockEarnPositions[0], displayProps: { title: 'Nuevo' } } as any
    expect(termLabel(t, 6, pool, String(730 * 86400))).toBe('neeruVaults.categories.days:730')
    expect(termLabel(t, 4, pool, String(180 * 86400))).toBe('neeruVaults.categories.oneEightyDays')
    expect(termLabel(t, 6, pool, '100')).toBe('Nuevo')
    expect(termLabel(t, 6, pool, '0')).toBe('Nuevo')
  })

  it('orders terms by the catalogue lock period, unknown ones last by id', () => {
    const secs: Record<number, string> = {
      0: '0',
      1: String(30 * 86400),
      4: String(180 * 86400),
      6: String(120 * 86400),
      5: String(365 * 86400),
    }
    expect(pesosTermOrder([5, 11, 4, 0, 6, 1, 10], (id) => secs[id])).toEqual([
      0, 1, 6, 4, 5, 10, 11,
    ])
  })

  it('prefers the catalogue rate and falls back to the pool rate', () => {
    expect(termRateEa({ annualEffectivePercentage: 12.5 }, mockEarnPositions[0])).toBe(12.5)
    const noRate = {
      ...mockEarnPositions[0],
      dataProps: { ...mockEarnPositions[0].dataProps, yieldRates: [] },
    }
    expect(termRateEa(null, noRate as any)).toBeNull()
  })

  it('formats rates with two decimals', () => {
    expect(formatRate(9.5)).toBe('9,50')
  })

  it('values positions as amount plus interest', () => {
    expect(positionValue(p({}))?.toString()).toBe('105')
    const { total, earned } = sumPositions([p({}), p({ amount: '50', accruedInterest: '' })])
    expect(total?.toString()).toBe('155')
    expect(earned?.toString()).toBe('5')
  })

  it('finds the next fixed-term exit after now', () => {
    const flexible = p({ category: 0, endTs: 500 })
    const past = p({ endTs: 100 })
    const later = p({ endTs: 3000 })
    const sooner = p({ endTs: 2000 })
    expect(nextExit([flexible, past, later, sooner], 1000)).toBe(sooner)
    expect(nextExit([flexible, past], 1000)).toBeNull()
  })

  it('converts dollars to pesos with the Pesos token price, not the local rate', () => {
    const copm = { priceUsd: new BigNumber(0.00025), lastKnownPriceUsd: null }
    expect(usdToCop(10, copm)?.toString()).toBe('40000')
    expect(
      usdToCop(10, { priceUsd: null, lastKnownPriceUsd: new BigNumber(0.0005) })?.toString()
    ).toBe('20000')
    expect(usdToCop(10, { priceUsd: null, lastKnownPriceUsd: null })).toBeNull()
    expect(usdToCop(10, undefined)).toBeNull()
  })

  it('estimates earnings with compound E.A. and none without a rate', () => {
    expect(estimateEarnings(100000, 10, 365)?.toFixed(0)).toBe('10000')
    expect(estimateEarnings(100000, null, 30)).toBeNull()
    expect(estimateEarnings(100000, 0, 30)).toBeNull()
  })

  it('turns catalogue seconds into days', () => {
    expect(termDays('7776000')).toBe(90)
    expect(termDays(null)).toBeNull()
    expect(termDays('0')).toBeNull()
  })

  it('counts whole days left, never negative', () => {
    expect(daysUntil(86400 + 1, 0)).toBe(2)
    expect(daysUntil(0, 100)).toBe(0)
  })
})

describe('positionValue and sumPositions with unknown interest', () => {
  const base = {
    positionId: 'p',
    category: 1,
    amount: '10000',
    accruedInterest: '50',
  } as any
  it('is null when the interest is unknown', () => {
    expect(positionValue({ ...base, accruedInterest: null })).toBeNull()
    expect(positionValue(base)?.toFixed()).toBe('10050')
    expect(sumPositions([base, { ...base, accruedInterest: null }])).toEqual({
      total: null,
      earned: null,
    })
    expect(sumPositions([base, base]).total?.toFixed()).toBe('20100')
  })
})

describe('positionBreakdown', () => {
  const base = {
    positionId: 'p',
    category: 1,
    amount: '516560',
    accruedInterest: '377',
    renewedFromPositionId: 'p0',
  } as any
  it('splits a renewal chain into what was put in and all the interest', () => {
    const b = positionBreakdown({ ...base, originalAmount: '500000' })
    expect(b.kind).toBe('original')
    expect(b.base.toFixed()).toBe('500000')
    expect(b.prior?.toFixed()).toBe('16560')
    expect(b.interest?.toFixed()).toBe('16937')
    expect(b.base.plus(b.interest!).toFixed()).toBe(positionValue(base)?.toFixed())
    expect(sumPositions([{ ...base, originalAmount: '500000' }]).earned?.toFixed()).toBe('16937')
  })
  it('without the original amount a renewed position only has this term', () => {
    const b = positionBreakdown(base)
    expect(b.kind).toBe('renewedTerm')
    expect(b.base.toFixed()).toBe('516560')
    expect(b.interest?.toFixed()).toBe('377')
    expect(positionBreakdown({ ...base, renewedFromPositionId: null }).kind).toBe('new')
  })
  it('ignores an original amount above the current amount', () => {
    expect(positionBreakdown({ ...base, originalAmount: '600000' }).kind).toBe('renewedTerm')
  })
})
