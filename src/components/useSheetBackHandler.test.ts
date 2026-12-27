import { act, renderHook } from '@testing-library/react-native'
import { BackHandler } from 'react-native'
import useSheetBackHandler from 'src/components/useSheetBackHandler'

type Listener = () => boolean | null | undefined

let listeners: Listener[] = []

// Mirrors BackHandler: newest listener first, stop at the first that handles it.
function pressBack(): boolean {
  for (const listener of [...listeners].reverse()) {
    if (listener()) return true
  }
  return false
}

beforeEach(() => {
  listeners = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.push(listener)
    return {
      remove: () => {
        listeners = listeners.filter((l) => l !== listener)
      },
    }
  })
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('useSheetBackHandler', () => {
  it('does not take back while the sheet is closed', async () => {
    const onBack = jest.fn()
    renderHook(() => useSheetBackHandler(onBack))

    expect(pressBack()).toBe(false)
    expect(onBack).not.toHaveBeenCalled()
  })

  it('takes back while open, before the screen handler registered earlier', async () => {
    const screenHandler = jest.fn(() => true)
    listeners.push(screenHandler)
    const onBack = jest.fn()
    const { result } = renderHook(() => useSheetBackHandler(onBack))

    await act(async () => result.current(0))

    expect(pressBack()).toBe(true)
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(screenHandler).not.toHaveBeenCalled()
  })

  it('lets back through again once the sheet reports closed (drag, tap outside or back)', async () => {
    const onBack = jest.fn()
    const { result } = renderHook(() => useSheetBackHandler(onBack))

    await act(async () => result.current(0))
    await act(async () => result.current(-1))

    expect(pressBack()).toBe(false)
    expect(onBack).not.toHaveBeenCalled()
  })

  it('keeps one listener while the sheet moves between snap points', async () => {
    const { result } = renderHook(() => useSheetBackHandler(jest.fn()))

    await act(async () => result.current(0))
    await act(async () => result.current(1))

    expect(listeners).toHaveLength(1)
  })

  it('closes only the top sheet when two are stacked', async () => {
    const lowerBack = jest.fn()
    const upperBack = jest.fn()
    const lower = renderHook(() => useSheetBackHandler(lowerBack))
    const upper = renderHook(() => useSheetBackHandler(upperBack))

    await act(async () => lower.result.current(0))
    await act(async () => upper.result.current(0))

    pressBack()
    expect(upperBack).toHaveBeenCalledTimes(1)
    expect(lowerBack).not.toHaveBeenCalled()

    await act(async () => upper.result.current(-1))
    pressBack()
    expect(lowerBack).toHaveBeenCalledTimes(1)
  })

  it('removes its listener on unmount', async () => {
    const { result, unmount } = renderHook(() => useSheetBackHandler(jest.fn()))

    await act(async () => result.current(0))
    unmount()

    expect(listeners).toHaveLength(0)
  })

  it('calls the latest onBack', async () => {
    const first = jest.fn()
    const second = jest.fn()
    const { result, rerender } = renderHook(({ cb }) => useSheetBackHandler(cb), {
      initialProps: { cb: first },
    })

    await act(async () => result.current(0))
    rerender({ cb: second })
    pressBack()

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
