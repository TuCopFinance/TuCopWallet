import { renderHook } from '@testing-library/react-native'
import { useOnReconnect } from 'src/networkInfo/useOnReconnect'

let mockConnected = true
jest.mock('src/redux/hooks', () => ({
  useSelector: (selector: (state: unknown) => unknown) =>
    selector({ networkInfo: { connected: mockConnected } }),
}))

describe('useOnReconnect', () => {
  beforeEach(() => {
    mockConnected = true
  })

  it('does nothing while the connection stays up', () => {
    const onReconnect = jest.fn()
    const { rerender } = renderHook(() => useOnReconnect(onReconnect))
    rerender({})
    expect(onReconnect).not.toHaveBeenCalled()
  })

  it('runs once when the connection comes back, and again on the next drop and return', () => {
    const onReconnect = jest.fn()
    mockConnected = false
    const { rerender } = renderHook(() => useOnReconnect(onReconnect))
    expect(onReconnect).not.toHaveBeenCalled()

    mockConnected = true
    rerender({})
    expect(onReconnect).toHaveBeenCalledTimes(1)
    rerender({})
    expect(onReconnect).toHaveBeenCalledTimes(1)

    mockConnected = false
    rerender({})
    mockConnected = true
    rerender({})
    expect(onReconnect).toHaveBeenCalledTimes(2)
  })

  it('calls the latest callback', () => {
    const first = jest.fn()
    const second = jest.fn()
    mockConnected = false
    let current = first
    const { rerender } = renderHook(() => useOnReconnect(current))
    current = second
    mockConnected = true
    rerender({})
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
