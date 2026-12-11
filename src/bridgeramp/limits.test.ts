import { applyClientLimits, usdcInRange, usdcTierRange } from 'src/bridgeramp/limits'
import { getDynamicConfigParams } from 'src/statsig'
import { ClientLimitsHalf } from 'src/tucopramp/clientLimits'

jest.mock('src/statsig')

const mockConfig = jest.mocked(getDynamicConfigParams)

function half(services: ClientLimitsHalf['services']): ClientLimitsHalf {
  return {
    level: 2,
    level_name: 'basico',
    manual: false,
    blocked: false,
    next_level: null,
    services,
  }
}

const usdcService = (min: string | null, max: string | null) => ({
  currency: 'USDC' as const,
  available: true,
  min_per_operation: min,
  max_per_operation: max,
  day: null,
  month: null,
  open_operations: null,
})

describe('usdcTierRange', () => {
  it('reads the range from remote config', () => {
    mockConfig.mockReturnValue({ payMin: 10, payMax: 5_000 } as any)
    expect(usdcTierRange('pay')).toEqual({ min: 10, max: 5_000 })
  })

  it('falls back to the built-in range when the config is missing or invalid', () => {
    mockConfig.mockReturnValue(undefined as any)
    expect(usdcTierRange('withdraw')).toEqual({ min: 50, max: 2_000 })
    mockConfig.mockReturnValue({ payMin: 600, payMax: 500 } as any)
    expect(usdcTierRange('pay')).toEqual({ min: 15, max: 500 })
  })
})

describe('applyClientLimits', () => {
  const tier = { min: 15, max: 500 }

  it('narrows the tier range to the person level', () => {
    expect(applyClientLimits(tier, half({ pay: usdcService('20', '100') }), 'pay')).toEqual({
      min: 20,
      max: 100,
    })
  })

  it('never widens the tier range', () => {
    expect(applyClientLimits(tier, half({ pay: usdcService('5', '2000') }), 'pay')).toEqual(tier)
  })

  it('ignores a level max of zero or less', () => {
    expect(applyClientLimits(tier, half({ pay: usdcService('20', '0') }), 'pay')).toEqual({
      min: 20,
      max: 500,
    })
    expect(applyClientLimits(tier, half({ pay: usdcService(null, '-5') }), 'pay')).toEqual(tier)
  })

  it('keeps the tier range without levels or for another currency', () => {
    expect(applyClientLimits(tier, null, 'pay')).toEqual(tier)
    expect(
      applyClientLimits(
        tier,
        half({ pay: { ...usdcService('20', '100'), currency: 'COP' } }),
        'pay'
      )
    ).toEqual(tier)
    expect(
      applyClientLimits(
        tier,
        half({ pay: { ...usdcService(null, null), available: false } }),
        'pay'
      )
    ).toEqual(tier)
  })
})

describe('usdcInRange', () => {
  it('includes both ends', () => {
    const range = { min: 15, max: 100 }
    expect(usdcInRange('15', range)).toBe(true)
    expect(usdcInRange('100', range)).toBe(true)
    expect(usdcInRange('14.99', range)).toBe(false)
    expect(usdcInRange('abc', range)).toBe(false)
  })
})
