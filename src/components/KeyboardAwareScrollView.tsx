import * as React from 'react'
import {
  EmitterSubscription,
  findNodeHandle,
  Keyboard,
  Platform,
  ScrollView,
  ScrollViewProps,
  TextInput,
  UIManager,
} from 'react-native'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ComponentOrHandle = any

interface Props extends ScrollViewProps {
  hasNavBar?: boolean
  // For a short form whose field sits near the end: while the keyboard is
  // open, the end of the content (the notice or error under the field) stays
  // in view above the footer, also when that notice appears while typing.
  keepEndInView?: boolean
}

// Keeps the focused input into view when the keyboard is shown
export default class KeyboardAwareScrollView extends React.Component<Props> {
  scrollViewRef = React.createRef<ScrollView>()
  showListener: EmitterSubscription | undefined
  shownListener: EmitterSubscription | undefined
  hideListener: EmitterSubscription | undefined
  keyboardOpen = false

  scrollToEndIfOpen = () => {
    if (this.props.keepEndInView && this.keyboardOpen) {
      this.scrollViewRef.current?.scrollToEnd({ animated: true })
    }
  }

  componentDidMount() {
    // keyboardDidShow: by then the KeyboardSpacer or the inset is applied, so the end is final.
    this.shownListener = Keyboard.addListener('keyboardDidShow', () => {
      this.keyboardOpen = true
      requestAnimationFrame(this.scrollToEndIfOpen)
    })
    this.hideListener = Keyboard.addListener('keyboardDidHide', () => {
      this.keyboardOpen = false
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
    const { hasNavBar, keepEndInView, onContentSizeChange, ...other } = this.props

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
      />
    )
  }
}
