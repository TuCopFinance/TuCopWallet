import { render } from '@testing-library/react-native'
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
  it('drops the bottom space and tightens the rows when compact', () => {
    const { toJSON } = render(
      <NumberKeypad onDigitPress={jest.fn()} onBackspacePress={jest.fn()} compact />
    )
    const style = StyleSheet.flatten(
      (toJSON() as unknown as { props: { style: object } }).props.style
    )
    expect(style).toMatchObject({ paddingBottom: 0, marginBottom: 0 })
    expect((style as { gap: number }).gap).toBeLessThan(38)
  })
})
