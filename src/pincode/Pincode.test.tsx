import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import Pincode from 'src/pincode/Pincode'
import { createMockStore } from 'test/utils'

function renderPincode(onChangePin: jest.Mock) {
  // The parent never re-renders here, like taps that land before React commits.
  return render(
    <Provider store={createMockStore()}>
      <Pincode pin="" onChangePin={onChangePin} onCompletePin={jest.fn()} />
    </Provider>
  )
}

describe('Pincode', () => {
  it('keeps every digit of fast taps that arrive before the parent re-renders', () => {
    const onChangePin = jest.fn()
    const { getByTestId } = renderPincode(onChangePin)
    fireEvent.press(getByTestId('digit1'))
    fireEvent.press(getByTestId('digit2'))
    fireEvent.press(getByTestId('digit3'))
    expect(onChangePin.mock.calls.map(([value]) => value)).toEqual(['1', '12', '123'])
  })

  it('backspace removes the last fast-typed digit', () => {
    const onChangePin = jest.fn()
    const { getByTestId } = renderPincode(onChangePin)
    fireEvent.press(getByTestId('digit4'))
    fireEvent.press(getByTestId('digit5'))
    fireEvent.press(getByTestId('Backspace'))
    expect(onChangePin).toHaveBeenLastCalledWith('4')
  })

  it('starts over after the parent clears a wrong PIN, even with fast taps', () => {
    const onChangePin = jest.fn()
    const store = createMockStore()
    const ui = (pin: string) => (
      <Provider store={store}>
        <Pincode pin={pin} onChangePin={onChangePin} onCompletePin={jest.fn()} />
      </Provider>
    )
    const { getByTestId, rerender } = render(ui('123'))
    fireEvent.press(getByTestId('digit4'))
    expect(onChangePin).toHaveBeenLastCalledWith('1234')
    // Wrong PIN: the parent resets to ''.
    rerender(ui(''))
    fireEvent.press(getByTestId('digit5'))
    fireEvent.press(getByTestId('digit6'))
    expect(onChangePin.mock.calls.slice(-2).map(([value]) => value)).toEqual(['5', '56'])
  })

  it('stops at the PIN length', () => {
    const onChangePin = jest.fn()
    const { getByTestId } = renderPincode(onChangePin)
    for (const d of [1, 2, 3, 4, 5, 6]) {
      fireEvent.press(getByTestId(`digit${d}`))
    }
    expect(onChangePin).toHaveBeenCalledTimes(4)
    expect(onChangePin).toHaveBeenLastCalledWith('1234')
  })
})
