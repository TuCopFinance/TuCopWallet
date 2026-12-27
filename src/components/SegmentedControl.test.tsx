import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { StyleSheet } from 'react-native'
import colors from 'src/styles/colors'
import SegmentedControl from 'src/components/SegmentedControl'

describe(SegmentedControl, () => {
  it('renders correctly', () => {
    const onChange = jest.fn()
    const { getByLabelText } = render(
      <SegmentedControl values={['Tab1', 'Tab2']} selectedIndex={1} onChange={onChange} />
    )

    const tab1 = getByLabelText('Tab1')
    expect(tab1).toBeDefined()
    expect(tab1.props.accessibilityRole).toBe('button')
    // For some reason this isn't set in Jest
    // TODO: investigate why
    // expect(tab1.props.accessibilityStates).toBe([])
    const tab2 = getByLabelText('Tab2')
    expect(tab2).toBeDefined()
    expect(tab1.props.accessibilityRole).toBe('button')
    // For some reason this isn't set in Jest
    // TODO: investigate why
    // expect(tab2.props.accessibilityStates).toBe(['selected'])

    fireEvent.press(tab1)
    expect(onChange).toHaveBeenCalledWith('Tab1', 0)
  })

  it('keeps a black pill and a fixed size on the second tab', () => {
    const { getByTestId } = render(
      <SegmentedControl values={['Tab1', 'Tab2']} selectedIndex={1} />
    )
    const container = getByTestId('SegmentedControl')
    fireEvent(container, 'layout', { nativeEvent: { layout: { width: 200 } } })

    const style = StyleSheet.flatten(container.props.style)
    expect(style.height).toBe(44)
    expect(style.flexShrink).toBe(0)
    expect(style.flex).toBeUndefined()
    expect(style.borderColor).toBe(colors.black)
    expect(StyleSheet.flatten(getByTestId('SegmentedControl/Slider').props.style)).toEqual(
      expect.objectContaining({ backgroundColor: colors.black, width: 100 })
    )
  })

  it('keeps the stretching camera layout for the QR bar', () => {
    const { getByTestId } = render(
      <SegmentedControl values={['Tab1', 'Tab2']} selectedIndex={0} invertOnCamera />
    )
    const style = StyleSheet.flatten(getByTestId('SegmentedControl').props.style)
    expect(style.flex).toBe(1)
    expect(style.height).toBe(24)
  })
})
