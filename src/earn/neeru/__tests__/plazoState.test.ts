import { plazoState } from 'src/earn/neeru/plazoState'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'

const NOW = 1_800_000_000
const DAY = 86400

const position = (overrides: Partial<NeeruIndividualPosition> = {}): NeeruIndividualPosition => ({
  positionId: 'pos-1',
  category: 1,
  categoryLabel: '90 dias',
  amount: '10000',
  accruedInterest: '82.5',
  rateValue: '1',
  monthlyRatePercentage: 1.0,
  startTs: NOW - 30 * DAY,
  endTs: NOW + 60 * DAY,
  depositBlock: 0,
  depositTxHash: '0x' + 'a'.repeat(64),
  renewedFromPositionId: null,
  currentPayoutIfClosed: {
    amount: '10000',
    interest: '82.5',
    penaltyBps: 2000,
    interestAfterPenalty: '66',
    total: '10066',
    isEarly: true,
  },
  ...overrides,
})

const matured = (overrides: Partial<NeeruIndividualPosition> = {}) =>
  position({
    startTs: NOW - 92 * DAY,
    endTs: NOW - 2 * DAY,
    currentPayoutIfClosed: { ...position().currentPayoutIfClosed, penaltyBps: 0, isEarly: false },
    ...overrides,
  })

describe('plazoState', () => {
  it('flexible positions have no term', () => {
    const s = plazoState(position({ category: 0 }), NOW)
    expect(s.phase).toBe('flexible')
    expect(s.elapsed).toBe(0)
    expect(s.windowDaysLeft).toBe(0)
  })

  it('running without backend status uses isEarly and the catalogue window', () => {
    const s = plazoState(position(), NOW, 7 * DAY)
    expect(s.phase).toBe('running')
    expect(s.daysToEnd).toBe(60)
    expect(s.freeUntilTs).toBe(NOW + 67 * DAY)
    expect(s.elapsed).toBeCloseTo(1 / 3)
    expect(s.windowDaysLeft).toBe(0)
  })

  it('free window without backend status counts the days left', () => {
    const s = plazoState(matured(), NOW, 7 * DAY)
    expect(s.phase).toBe('free')
    expect(s.daysToRenew).toBe(5)
    expect(s.windowDays).toBe(7)
    expect(s.windowDaysLeft).toBe(5)
    expect(s.elapsed).toBe(1)
    expect(s.lastDay).toBe(false)
  })

  it('marks the last day of the free window', () => {
    const s = plazoState(matured({ freeUntilTs: NOW + 3600 }), NOW)
    expect(s.phase).toBe('free')
    expect(s.lastDay).toBe(true)
    expect(s.windowDaysLeft).toBe(1)
  })

  it('past the free window without status is renewing', () => {
    const s = plazoState(matured({ endTs: NOW - 8 * DAY }), NOW, 7 * DAY)
    expect(s.phase).toBe('renewing')
    expect(s.windowDaysLeft).toBe(0)
  })

  it('backend status wins over the device clock', () => {
    expect(plazoState(matured({ status: 'active' }), NOW).phase).toBe('running')
    expect(plazoState(position({ status: 'claimable' }), NOW).phase).toBe('free')
    expect(plazoState(matured({ status: 'pending' }), NOW).phase).toBe('renewing')
  })

  it('uses backend freeUntilTs when present, over the catalogue', () => {
    const s = plazoState(matured({ freeUntilTs: NOW + 2 * DAY + 60 }), NOW, 30 * DAY)
    expect(s.freeUntilTs).toBe(NOW + 2 * DAY + 60)
    expect(s.daysToRenew).toBe(3)
    expect(s.windowDays).toBe(5)
  })

  it('has no date when neither the position nor the catalogue gives the window', () => {
    const running = plazoState(position(), NOW)
    expect(running.freeUntilTs).toBeNull()
    expect(running.daysToRenew).toBeNull()
    expect(running.windowDays).toBeNull()
    const s = plazoState(matured({ endTs: NOW - 30 * DAY }), NOW)
    expect(s.phase).toBe('free')
    expect(s.freeUntilTs).toBeNull()
    expect(s.lastDay).toBe(false)
    expect(s.windowDaysLeft).toBe(0)
  })

  it('follows a longer catalogue window', () => {
    const s = plazoState(matured(), NOW, 14 * DAY)
    expect(s.windowDays).toBe(14)
    expect(s.windowDaysLeft).toBe(12)
  })

  it('renewed only with both the previous position id and amount', () => {
    expect(plazoState(position({ renewedFromPositionId: 'pos-0' }), NOW).renewed).toBe(false)
    expect(plazoState(position({ previousAmount: '9000' }), NOW).renewed).toBe(false)
    const s = plazoState(position({ renewedFromPositionId: 'pos-0', previousAmount: '9000' }), NOW)
    expect(s.renewed).toBe(true)
    expect(s.previousAmount?.toFixed()).toBe('9000')
  })
})
