import { act, renderHook } from '@testing-library/react-native'
import {
  forgetIdentityLimit,
  rememberIdentityLimit,
  useIdentityLimitLock,
} from 'src/tucopramp/identityLimit'

describe('useIdentityLimitLock', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    forgetIdentityLimit()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('locks only for identity_rate_limited and only until Retry-After', () => {
    rememberIdentityLimit('identity_rate_limited', 30)
    const { result, rerender } = renderHook(
      ({ code }: { code: string | null }) => useIdentityLimitLock(code),
      { initialProps: { code: 'identity_rate_limited' as string | null } }
    )
    expect(result.current).toBe(true)
    rerender({ code: 'rate_limited_ip' })
    expect(result.current).toBe(false)
    rerender({ code: 'identity_rate_limited' })
    void act(() => {
      jest.advanceTimersByTime(30_000)
    })
    expect(result.current).toBe(false)
  })

  it('follows a later, longer Retry-After', () => {
    rememberIdentityLimit('identity_rate_limited', 10)
    const { result } = renderHook(() => useIdentityLimitLock('identity_rate_limited'))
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
    const { result } = renderHook(() => useIdentityLimitLock('identity_rate_limited'))
    expect(result.current).toBe(false)
  })
})
