import { act, render, renderHook } from '@testing-library/react-native'
import React from 'react'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import {
  forgetIdentityLimit,
  identityLimitGroup,
  isIdentityLimitLocked,
  localIdentityRefusal,
  rememberIdentityLimit,
  useIdentityLimitLock,
} from 'src/tucopramp/identityLimit'

describe('identity limit wait', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    forgetIdentityLimit()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('locks every screen of the group until Retry-After passes', () => {
    rememberIdentityLimit('identity_rate_limited', 30, 'direct')
    const { result } = renderHook(() => useIdentityLimitLock('direct'))
    expect(result.current).toBe(true)
    void act(() => {
      jest.advanceTimersByTime(29_000)
    })
    expect(result.current).toBe(true)
    void act(() => {
      jest.advanceTimersByTime(1_000)
    })
    expect(result.current).toBe(false)
  })

  it('leaves the other groups free', () => {
    rememberIdentityLimit('identity_rate_limited', 30, 'p2p')
    expect(isIdentityLimitLocked('p2p')).toBe(true)
    expect(isIdentityLimitLocked('direct')).toBe(false)
    expect(isIdentityLimitLocked('party')).toBe(false)
    const { result } = renderHook(() => useIdentityLimitLock('direct'))
    expect(result.current).toBe(false)
  })

  it('holds every group when the refused call has no group', () => {
    rememberIdentityLimit('identity_rate_limited', 30, null)
    expect(isIdentityLimitLocked('p2p')).toBe(true)
    expect(isIdentityLimitLocked('direct')).toBe(true)
    expect(isIdentityLimitLocked('party')).toBe(true)
  })

  it('follows a later, longer Retry-After', () => {
    rememberIdentityLimit('identity_rate_limited', 10, 'party')
    const { result } = renderHook(() => useIdentityLimitLock('party'))
    rememberIdentityLimit('identity_rate_limited', 60, 'party')
    void act(() => {
      jest.advanceTimersByTime(10_000)
    })
    expect(result.current).toBe(true)
    void act(() => {
      jest.advanceTimersByTime(50_000)
    })
    expect(result.current).toBe(false)
  })

  it('ignores other codes and missing or bad Retry-After values', () => {
    rememberIdentityLimit('rate_limited_wallet', 30, 'direct')
    rememberIdentityLimit('identity_rate_limited', undefined, 'direct')
    rememberIdentityLimit('identity_rate_limited', Number.NaN, 'direct')
    rememberIdentityLimit('identity_rate_limited', 0, 'direct')
    expect(isIdentityLimitLocked('direct')).toBe(false)
    const { result } = renderHook(() => useIdentityLimitLock('direct'))
    expect(result.current).toBe(false)
  })

  it('puts each limited create in the group the backend counts it in', () => {
    const groups: Array<[string, string]> = [
      ['/p2p/onramp/orders', 'p2p'],
      ['/p2p/offramp/orders', 'p2p'],
      ['/parties', 'party'],
      ['/deposits', 'direct'],
      ['/withdrawals', 'direct'],
      ['/payments', 'direct'],
    ]
    for (const [path, group] of groups) {
      expect(identityLimitGroup('POST', path)).toBe(group)
      expect(identityLimitGroup('GET', path)).toBeNull()
    }
    expect(identityLimitGroup('POST', '/payments/pay_1/cancel')).toBeNull()
    expect(identityLimitGroup('POST', '/quotes')).toBeNull()
    expect(identityLimitGroup('POST', '/sessions/wallet')).toBeNull()
  })

  it('builds the local refusal with the seconds left', () => {
    rememberIdentityLimit('identity_rate_limited', 90, 'direct', 1_000)
    expect(localIdentityRefusal('direct', 31_500)).toMatchObject({
      httpStatus: 429,
      code: 'identity_rate_limited',
      retryAfterSeconds: 60,
    })
  })

  it('shows the notice while its group waits, unless hidden', () => {
    rememberIdentityLimit('identity_rate_limited', 5, 'direct')
    const shown = render(<IdentityLimitNotice group="direct" />)
    expect(shown.getByTestId('identity-limit-notice')).toHaveTextContent(
      'rampCommon.serviceErrors.identityLimited'
    )
    const hidden = render(<IdentityLimitNotice group="direct" hidden />)
    expect(hidden.queryByTestId('identity-limit-notice')).toBeNull()
    const other = render(<IdentityLimitNotice group="p2p" />)
    expect(other.queryByTestId('identity-limit-notice')).toBeNull()
    void act(() => {
      jest.advanceTimersByTime(5_000)
    })
    expect(shown.queryByTestId('identity-limit-notice')).toBeNull()
  })
})
