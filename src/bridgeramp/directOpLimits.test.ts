import {
  _resetDirectOpLimitsForTests,
  readDirectOpRanges,
  refreshDirectOpLimits,
} from 'src/bridgeramp/directOpLimits'
import { usdcTierRange } from 'src/bridgeramp/limits'
import { platformFetch } from 'src/bridgeramp/platformClient'

jest.mock('src/bridgeramp/platformClient', () => ({ platformFetch: jest.fn() }))
jest.mock('src/statsig', () => ({ getDynamicConfigParams: jest.fn(() => undefined) }))

const money = (amount: string) => ({ amount, asset: 'USDC' })
const body = {
  tier: 'growth',
  pay: { minimum_per_operation: money('10'), maximum_per_operation: money('1500') },
  withdraw: { minimum_per_operation: money('25'), maximum_per_operation: money('5000') },
}

describe('direct op limits', () => {
  beforeEach(() => {
    _resetDirectOpLimitsForTests()
    jest.mocked(platformFetch).mockReset()
  })

  it('uses the starter values until the ramp answers', () => {
    expect(usdcTierRange('withdraw')).toEqual({ min: 50, max: 2000 })
    expect(usdcTierRange('pay')).toEqual({ min: 15, max: 500 })
  })

  it('reads the ranges with the session and serves them to every service it names', async () => {
    jest.mocked(platformFetch).mockResolvedValue(body)
    await refreshDirectOpLimits('tps_1', 1_000)
    expect(platformFetch).toHaveBeenCalledWith({
      method: 'GET',
      path: '/direct-op-limits',
      partySession: 'tps_1',
    })
    expect(usdcTierRange('withdraw')).toEqual({ min: 25, max: 5000 })
    expect(usdcTierRange('pay')).toEqual({ min: 10, max: 1500 })
    // Not in the answer: the starter value stays.
    expect(usdcTierRange('deposit')).toEqual({ min: 50, max: 2000 })
  })

  it('asks again only after 5 minutes', async () => {
    jest.mocked(platformFetch).mockResolvedValue(body)
    await refreshDirectOpLimits('tps_1', 1_000)
    await refreshDirectOpLimits('tps_1', 1_000 + 60_000)
    expect(platformFetch).toHaveBeenCalledTimes(1)
    await refreshDirectOpLimits('tps_1', 1_000 + 5 * 60_000 + 1)
    expect(platformFetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the current values when the call fails', async () => {
    jest.mocked(platformFetch).mockResolvedValueOnce(body)
    await refreshDirectOpLimits('tps_1', 1_000)
    jest.mocked(platformFetch).mockRejectedValueOnce(new Error('503'))
    await refreshDirectOpLimits('tps_1', 1_000 + 6 * 60_000)
    expect(usdcTierRange('withdraw')).toEqual({ min: 25, max: 5000 })
  })

  it('drops amounts that are not a usable dollar range', () => {
    expect(
      readDirectOpRanges({
        tier: 'starter',
        pay: { minimum_per_operation: money('600'), maximum_per_operation: money('500') },
        withdraw: {
          minimum_per_operation: { amount: '50', asset: 'COP' },
          maximum_per_operation: money('2000'),
        },
        deposit: { minimum_per_operation: money('abc'), maximum_per_operation: money('2000') },
      })
    ).toEqual({})
  })
})
