import { act, renderHook } from '@testing-library/react-native'
import { useNowSeconds } from 'src/earn/neeru/useNowSeconds'

describe('useNowSeconds', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-15T12:00:00Z'))
  })
  afterEach(() => jest.useRealTimers())

  it('ticks once a minute', () => {
    const { result } = renderHook(() => useNowSeconds())
    const start = result.current
    void act(() => {
      jest.advanceTimersByTime(60_000)
    })
    expect(result.current).toBe(start + 60)
  })

  it('ticks when the screen regains focus', () => {
    let onFocus: () => void = () => undefined
    const unsubscribe = jest.fn()
    const navigation = {
      addListener: jest.fn((_event: 'focus', callback: () => void) => {
        onFocus = callback
        return unsubscribe
      }),
    }
    const { result, unmount } = renderHook(() => useNowSeconds(navigation))
    const start = result.current
    jest.setSystemTime(new Date('2026-12-15T12:00:30Z'))
    void act(() => onFocus())
    expect(result.current).toBe(start + 30)
    unmount()
    expect(unsubscribe).toHaveBeenCalled()
  })
})
