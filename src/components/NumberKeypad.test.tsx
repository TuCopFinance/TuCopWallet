import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { StyleSheet } from 'react-native'
import NumberKeypad from 'src/components/NumberKeypad'

describe(NumberKeypad, () => {
  it('renders correctly without decimal separator', () => {
    const tree = render(<NumberKeypad onDigitPress={jest.fn()} onBackspacePress={jest.fn()} />)
    expect(tree).toMatchSnapshot()
  })
  it('renders correctly with decimal separator', () => {
    const tree = render(
      <NumberKeypad
        onDigitPress={jest.fn()}
        onBackspacePress={jest.fn()}
        decimalSeparator={','}
        onDecimalPress={jest.fn()}
      />
    )
    expect(tree).toMatchSnapshot()
  })
  it('keeps the round PIN keypad compact rule', () => {
    const { toJSON } = render(
      <NumberKeypad onDigitPress={jest.fn()} onBackspacePress={jest.fn()} compact variant="round" />
    )
    const style = StyleSheet.flatten(
      (toJSON() as unknown as { props: { style: object } }).props.style
    )
    expect(style).toMatchObject({ paddingBottom: 0, marginBottom: 0 })
    expect((style as { gap: number }).gap).toBeLessThan(38)
  })
  it('keeps every key at least 44 pt tall on short phones', () => {
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    const { getByTestId } = render(
      <NumberKeypad onDigitPress={jest.fn()} onBackspacePress={jest.fn()} compact />
    )
    for (const id of ['digit1', 'digit0', 'Backspace']) {
      const { height } = StyleSheet.flatten(getByTestId(id).props.style)
      expect(height).toBeGreaterThanOrEqual(44)
    }
    dimensions.mockRestore()
  })
  it('passes each key press through', () => {
    const onDigitPress = jest.fn()
    const onBackspacePress = jest.fn()
    const onDecimalPress = jest.fn()
    const { getByTestId } = render(
      <NumberKeypad
        onDigitPress={onDigitPress}
        onBackspacePress={onBackspacePress}
        decimalSeparator="."
        onDecimalPress={onDecimalPress}
      />
    )
    fireEvent.press(getByTestId('digit7'))
    fireEvent.press(getByTestId('digit.'))
    fireEvent.press(getByTestId('Backspace'))
    expect(onDigitPress).toHaveBeenCalledWith(7)
    expect(onDecimalPress).toHaveBeenCalled()
    expect(onBackspacePress).toHaveBeenCalled()
  })
})
