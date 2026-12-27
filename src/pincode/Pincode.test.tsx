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
