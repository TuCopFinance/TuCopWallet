import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Keyboard, Text, TextInput } from 'react-native'
import KeyboardAwareScrollView, { keepEndOffset } from 'src/components/KeyboardAwareScrollView'

type Handler = (event?: unknown) => void

function captureKeyboardListeners() {
  const handlers: Record<string, Handler[]> = {}
  jest.spyOn(Keyboard, 'addListener').mockImplementation((event: any, handler: any) => {
    ;(handlers[event] ??= []).push(handler)
    return { remove: jest.fn() } as any
  })
  return async (event: string, payload?: unknown) => {
    await act(async () => handlers[event]?.forEach((handler) => handler(payload)))
  }
}

describe('keepEndOffset', () => {
  it('scrolls just enough to show the end', () => {
    expect(keepEndOffset({ endY: 600, visibleHeight: 300, focusedInputY: null })).toBe(316)
  })

  it('never scrolls the field being typed in off the top', () => {
    // Names step: first field near the top, button and link far below it.
    expect(keepEndOffset({ endY: 600, visibleHeight: 300, focusedInputY: 120 })).toBe(104)
  })

  it('does not scroll when the end already fits', () => {
    expect(keepEndOffset({ endY: 200, visibleHeight: 300, focusedInputY: 80 })).toBe(0)
  })
})

describe('KeyboardAwareScrollView keepEndInView', () => {
  // The first render of the suite can take over 5 s on a loaded runner.
  jest.setTimeout(20000)

  const keyboard = { endCoordinates: { screenY: 400, height: 267 } }

  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  function renderView(keepEndInView: boolean, focusedInputY: number | null = null) {
    const emit = captureKeyboardListeners()
    const ref = React.createRef<KeyboardAwareScrollView>()
    const view = render(
      <KeyboardAwareScrollView ref={ref} keepEndInView={keepEndInView}>
        <Text>notice</Text>
      </KeyboardAwareScrollView>
    )
    const scroll = ref.current!.getScrollRef()! as any
    scroll.getInnerViewNode = jest.fn(() => 1)
    scroll.measureInWindow = jest.fn((cb: any) => cb(0, 100, 320, 500))
    const scrollTo = scroll.scrollTo as jest.Mock
    scrollTo.mockClear()
    const end = ref.current!.endRef.current as any
    if (end) end.measureLayout = jest.fn((_node: any, cb: any) => cb(0, 600))
    const input =
      focusedInputY === null
        ? null
        : { measureLayout: jest.fn((_node: any, cb: any) => cb(0, focusedInputY)) }
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(input as any)
    return { emit, view, scrollTo }
  }

  it('shows the end above the keyboard once it is open, and when the content grows', async () => {
    const { emit, view, scrollTo } = renderView(true)
    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 500)
    expect(scrollTo).not.toHaveBeenCalled()

    await emit('keyboardDidShow', keyboard)
    await act(async () => {
      jest.runAllTimers()
    })
    // 300 visible between the scroll top (100) and the keyboard (400).
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 316, animated: true })

    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 540)
    expect(scrollTo).toHaveBeenCalledTimes(2)

    await emit('keyboardDidHide')
    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 500)
    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  it('keeps the focused field in view when the end does not fit with it', async () => {
    const { emit, scrollTo } = renderView(true, 120)
    await emit('keyboardDidShow', keyboard)
    await act(async () => {
      jest.runAllTimers()
    })
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 104, animated: true })
  })

  it('leaves the scroll alone without the prop', async () => {
    const { emit, view, scrollTo } = renderView(false)
    expect(view.queryByTestId('KeyboardEnd')).toBeNull()
    await emit('keyboardDidShow', keyboard)
    await act(async () => {
      jest.runAllTimers()
    })
    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 540)
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
