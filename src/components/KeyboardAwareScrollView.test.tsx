import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Keyboard, Text } from 'react-native'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'

type Handler = () => void

function captureKeyboardListeners() {
  const handlers: Record<string, Handler[]> = {}
  jest.spyOn(Keyboard, 'addListener').mockImplementation((event: any, handler: any) => {
    ;(handlers[event] ??= []).push(handler)
    return { remove: jest.fn() } as any
  })
  return async (event: string) => {
    await act(async () => handlers[event]?.forEach((handler) => handler()))
  }
}

describe('KeyboardAwareScrollView keepEndInView', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  function renderView(keepEndInView: boolean) {
    const emit = captureKeyboardListeners()
    const ref = React.createRef<KeyboardAwareScrollView>()
    const view = render(
      <KeyboardAwareScrollView ref={ref} keepEndInView={keepEndInView}>
        <Text>notice</Text>
      </KeyboardAwareScrollView>
    )
    const scrollToEnd = ref.current!.getScrollRef()!.scrollToEnd as jest.Mock
    scrollToEnd.mockClear()
    return { emit, view, scrollToEnd }
  }

  it('keeps the end in view once the keyboard is open, and when the content grows', async () => {
    const { emit, view, scrollToEnd } = renderView(true)
    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 500)
    expect(scrollToEnd).not.toHaveBeenCalled()

    await emit('keyboardDidShow')
    await act(async () => {
      jest.runAllTimers()
    })
    expect(scrollToEnd).toHaveBeenCalledTimes(1)

    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 540)
    expect(scrollToEnd).toHaveBeenCalledTimes(2)

    await emit('keyboardDidHide')
    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 500)
    expect(scrollToEnd).toHaveBeenCalledTimes(2)
  })

  it('leaves the scroll alone without the prop', async () => {
    const { emit, view, scrollToEnd } = renderView(false)
    await emit('keyboardDidShow')
    await act(async () => {
      jest.runAllTimers()
    })
    fireEvent(view.getByTestId('KeyboardAwareScrollView'), 'contentSizeChange', 320, 540)
    expect(scrollToEnd).not.toHaveBeenCalled()
  })
})
