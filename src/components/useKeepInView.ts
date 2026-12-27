import { useRef } from 'react'
import { LayoutChangeEvent, ScrollView } from 'react-native'

// Scrolls as little as possible so the end of one block stays visible in a short scroll.
// With keepTop, the start of that block wins when the block is taller than the scroll.
export function useKeepInView(enabled: boolean, { keepTop = false } = {}) {
  const scrollRef = useRef<ScrollView>(null)
  const frame = useRef({ viewport: 0, top: 0, bottom: 0 })

  const apply = () => {
    const { viewport, top, bottom } = frame.current
    if (!enabled || !viewport || !bottom) return
    const toEnd = Math.max(0, bottom - viewport)
    scrollRef.current?.scrollTo({ y: keepTop ? Math.min(top, toEnd) : toEnd, animated: false })
  }

  return {
    scrollRef,
    onViewportLayout: (event: LayoutChangeEvent) => {
      frame.current.viewport = event.nativeEvent.layout.height
      apply()
    },
    onTargetLayout: (event: LayoutChangeEvent) => {
      const { y, height } = event.nativeEvent.layout
      frame.current.top = y
      frame.current.bottom = y + height
      apply()
    },
  }
}
