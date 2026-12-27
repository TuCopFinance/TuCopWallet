import { renderHook } from '@testing-library/react-native'
import { LayoutChangeEvent } from 'react-native'
import { useKeepInView } from 'src/components/useKeepInView'

const layout = (y: number, height: number) =>
  ({ nativeEvent: { layout: { x: 0, y, width: 300, height } } }) as LayoutChangeEvent

function setup(enabled: boolean, keepTop?: boolean) {
  const { result } = renderHook(() => useKeepInView(enabled, { keepTop }))
  const scrollTo = jest.fn()
  ;(result.current.scrollRef as any).current = { scrollTo }
  return { hook: result.current, scrollTo }
}

describe('useKeepInView', () => {
  it('scrolls just enough to show the end of the block', () => {
    const { hook, scrollTo } = setup(true)
    hook.onViewportLayout(layout(0, 120))
    hook.onTargetLayout(layout(40, 160))
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 80, animated: false })
  })

  it('does not scroll when the block fits', () => {
    const { hook, scrollTo } = setup(true)
    hook.onViewportLayout(layout(0, 300))
    hook.onTargetLayout(layout(40, 160))
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false })
  })

  it('keeps the start of a tall block in view with keepTop', () => {
    const { hook, scrollTo } = setup(true, true)
    hook.onViewportLayout(layout(0, 100))
    hook.onTargetLayout(layout(40, 300))
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 40, animated: false })
  })

  it('does nothing when disabled', () => {
    const { hook, scrollTo } = setup(false)
    hook.onViewportLayout(layout(0, 100))
    hook.onTargetLayout(layout(40, 300))
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
