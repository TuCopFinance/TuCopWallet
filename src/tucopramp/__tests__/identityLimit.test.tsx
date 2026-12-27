import { act, render, renderHook } from '@testing-library/react-native'
import React from 'react'
import IdentityLimitNotice from 'src/tucopramp/IdentityLimitNotice'
import {
  forgetIdentityLimit,
  isIdentityLimitedWrite,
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

  it('locks every screen until Retry-After passes', () => {
    rememberIdentityLimit('identity_rate_limited', 30)
    const { result } = renderHook(() => useIdentityLimitLock())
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

  it('follows a later, longer Retry-After', () => {
    rememberIdentityLimit('identity_rate_limited', 10)
    const { result } = renderHook(() => useIdentityLimitLock())
    rememberIdentityLimit('identity_rate_limited', 60)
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
    rememberIdentityLimit('rate_limited_wallet', 30)
    rememberIdentityLimit('identity_rate_limited', undefined)
    rememberIdentityLimit('identity_rate_limited', Number.NaN)
    rememberIdentityLimit('identity_rate_limited', 0)
    expect(isIdentityLimitLocked()).toBe(false)
    const { result } = renderHook(() => useIdentityLimitLock())
    expect(result.current).toBe(false)
  })

  it('counts only the limited creates', () => {
    for (const path of [
      '/p2p/onramp/orders',
      '/p2p/offramp/orders',
      '/parties',
      '/deposits',
      '/withdrawals',
      '/payments',
    ]) {
      expect(isIdentityLimitedWrite('POST', path)).toBe(true)
      expect(isIdentityLimitedWrite('GET', path)).toBe(false)
    }
    expect(isIdentityLimitedWrite('POST', '/payments/pay_1/cancel')).toBe(false)
    expect(isIdentityLimitedWrite('POST', '/quotes')).toBe(false)
    expect(isIdentityLimitedWrite('POST', '/sessions/wallet')).toBe(false)
  })

  it('builds the local refusal with the seconds left', () => {
    rememberIdentityLimit('identity_rate_limited', 90, 1_000)
    expect(localIdentityRefusal(31_500)).toMatchObject({
      httpStatus: 429,
      code: 'identity_rate_limited',
      retryAfterSeconds: 60,
    })
  })

  it('shows the notice while the wait lasts, unless hidden', () => {
    rememberIdentityLimit('identity_rate_limited', 5)
    const shown = render(<IdentityLimitNotice />)
    expect(shown.getByTestId('identity-limit-notice')).toHaveTextContent(
      'rampCommon.serviceErrors.identityLimited'
    )
    const hidden = render(<IdentityLimitNotice hidden />)
    expect(hidden.queryByTestId('identity-limit-notice')).toBeNull()
    void act(() => {
      jest.advanceTimersByTime(5_000)
    })
    expect(shown.queryByTestId('identity-limit-notice')).toBeNull()
  })
})
