import * as React from 'react'
import {
  EmitterSubscription,
  findNodeHandle,
  Keyboard,
  KeyboardEvent,
  Platform,
  ScrollView,
  ScrollViewProps,
  TextInput,
  UIManager,
  View,
} from 'react-native'
import { Spacing } from 'src/styles/styles'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ComponentOrHandle = any

interface Props extends ScrollViewProps {
  hasNavBar?: boolean
  // For a short form: while the keyboard is open, as much of the end of the
  // content (button, notice or error under the field) as fits stays in view,
  // also when it appears while typing, but never by pushing the field being
  // typed in off the top.
  keepEndInView?: boolean
}

// Offset for keepEndInView, in content coordinates. The end is measured from a
// marker after the children, not from the content height, which a growing
// content container stretches to the screen (that left a blank gap on iPhone).
export function keepEndOffset({
  endY,
  visibleHeight,
  focusedInputY,
}: {
  endY: number
  visibleHeight: number
  focusedInputY: number | null
}) {
  const showEnd = endY + Spacing.Regular16 - visibleHeight
  const keepField = focusedInputY === null ? showEnd : focusedInputY - Spacing.Regular16
  return Math.max(0, Math.min(showEnd, keepField))
}

// Keeps the focused input into view when the keyboard is shown
export default class KeyboardAwareScrollView extends React.Component<Props> {
  scrollViewRef = React.createRef<ScrollView>()
  endRef = React.createRef<View>()
  showListener: EmitterSubscription | undefined
  shownListener: EmitterSubscription | undefined
  hideListener: EmitterSubscription | undefined
  keyboardTop: number | null = null

  scrollToEndIfOpen = () => {
    const scroll = this.scrollViewRef.current
    const end = this.endRef.current
    const inner = scroll?.getInnerViewNode()
    const keyboardTop = this.keyboardTop
    if (!this.props.keepEndInView || keyboardTop === null || !scroll || !end || !inner) return
    ;(scroll as unknown as View).measureInWindow((_x, scrollTop, _width, scrollHeight) => {
      // Android already shrinks the scroll above the keyboard; iOS keeps its
      // height and insets it instead.
      const visibleHeight = Math.min(scrollHeight, keyboardTop - scrollTop)
      end.measureLayout(
        inner,
        (_endX, endY) => {
          const scrollTo = (focusedInputY: number | null) =>
            scroll.scrollTo({
              y: keepEndOffset({ endY, visibleHeight, focusedInputY }),
              animated: true,
            })
          const input = TextInput.State.currentlyFocusedInput()
          if (!input) {
            scrollTo(null)
            return
          }
          input.measureLayout(
            inner,
            (_inputX, inputY) => scrollTo(inputY),
            () => scrollTo(null)
          )
        },
        () => undefined
      )
    })
  }

  componentDidMount() {
    // keyboardDidShow: by then the KeyboardSpacer or the inset is applied, so the end is final.
    this.shownListener = Keyboard.addListener('keyboardDidShow', (event?: KeyboardEvent) => {
      this.keyboardTop = event?.endCoordinates?.screenY ?? null
      requestAnimationFrame(this.scrollToEndIfOpen)
    })
    this.hideListener = Keyboard.addListener('keyboardDidHide', () => {
      this.keyboardTop = null
    })
    const showListener = Platform.OS === 'android' ? 'keyboardDidShow' : 'keyboardWillShow'
    this.showListener = Keyboard.addListener(showListener, () => {
      if (this.props.keepEndInView) return
      // Wait for next frame so that the layout is updated first if there's a KeyboardSpacer
      // in the hierarchy, otherwise the scroll into view has no effect
      requestAnimationFrame(() => {
        const currentlyFocusedField = TextInput.State.currentlyFocusedInput()
        this.scrollInputIntoView(currentlyFocusedField, this.scrollViewRef.current)
      })
    })
  }

  componentWillUnmount() {
    if (this.showListener) {
      this.showListener.remove()
    }
    this.shownListener?.remove()
    this.hideListener?.remove()
  }

  getScrollRef() {
    return this.scrollViewRef.current
  }

  focusInputOrDismissKeyboard(inputRef: React.RefObject<TextInput>) {
    const input = inputRef.current
    if (input) {
      this.focusInputAndScrollIntoView(input, this.scrollViewRef.current)
    } else {
      Keyboard.dismiss()
    }
  }

  focusInputAndScrollIntoView(input: TextInput, scrollView: ScrollView | null) {
    input.focus()

    this.scrollInputIntoView(input, scrollView)
  }

  scrollInputIntoView(
    input: ComponentOrHandle,
    scrollView: ScrollView | null,
    customKeyboardHeight: number = 0
  ) {
    const inputHandle = findNodeHandle(input)
    const { hasNavBar } = this.props
    if (!inputHandle || !scrollView) {
      return
    }

    const innerViewNode = scrollView.getInnerViewNode()
    if (!innerViewNode) {
      return
    }

    // When multiple screens are in a stack navigator we need to be sure
    // the provided input is a child of the scrollview
    // otherwise we get an exception
    // @ts-ignore, react-native type defs are missing this one!
    UIManager.viewIsDescendantOf(inputHandle, innerViewNode, (isAncestor: boolean) => {
      if (isAncestor && scrollView) {
        scrollView.scrollResponderScrollNativeHandleToKeyboard(
          inputHandle,
          hasNavBar ? customKeyboardHeight + 0 : customKeyboardHeight + 120,
          true
        )
      }
    })
  }

  render() {
    const { hasNavBar, keepEndInView, onContentSizeChange, children, ...other } = this.props

    return (
      <ScrollView
        testID="KeyboardAwareScrollView"
        ref={this.scrollViewRef}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={
          keepEndInView
            ? (width, height) => {
                onContentSizeChange?.(width, height)
                this.scrollToEndIfOpen()
              }
            : onContentSizeChange
        }
        {...other}
      >
        {children}
        {keepEndInView && <View ref={this.endRef} collapsable={false} testID="KeyboardEnd" />}
      </ScrollView>
    )
  }
}
