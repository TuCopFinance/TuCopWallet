import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { StyleSheet, Text } from 'react-native'
import CustomHeader from 'src/components/header/CustomHeader'

const layout = (width: number) => ({ nativeEvent: { layout: { width, height: 40, x: 0, y: 0 } } })

describe('CustomHeader', () => {
  it('keeps the title on one line in the space between the buttons', () => {
    const { getByTestId } = render(
      <CustomHeader title="Enviar" left={<Text>left</Text>} right={<Text>right</Text>} />
    )
    expect(getByTestId('CustomHeaderTitle')).toHaveTextContent('Enviar')
    expect(getByTestId('CustomHeaderTitle').props.numberOfLines).toBe(1)
    expect(getByTestId('CustomHeaderTitleInRow')).toHaveStyle({ flex: 1, minWidth: 0 })
  })

  it('caps large text and uses the font line height so descenders are not cut', () => {
    const { getByTestId } = render(<CustomHeader title="Ajustes" />)
    const title = getByTestId('CustomHeaderTitle')
    expect(title.props.maxFontSizeMultiplier).toBe(1.3)
    expect(title.props.adjustsFontSizeToFit).toBe(true)
    expect(title.props.minimumFontScale).toBe(0.6)
    expect(StyleSheet.flatten(title.props.style).lineHeight).toBeUndefined()
  })

  it('gives both sides the width of the wider button group so the title stays centered', () => {
    const { getByTestId } = render(
      <CustomHeader title="Recargar" left={<Text>back</Text>} right={<Text>qr gear</Text>} />
    )
    const left = getByTestId('CustomHeaderLeft')
    const right = getByTestId('CustomHeaderRight')
    fireEvent(getByTestId('CustomHeaderLeftContent'), 'layout', layout(56))
    fireEvent(getByTestId('CustomHeaderRightContent'), 'layout', layout(98))
    expect(left).toHaveStyle({ width: 98 })
    expect(right).toHaveStyle({ width: 98 })
  })

  it('with only a back button both sides match it', () => {
    const { getByTestId } = render(<CustomHeader title="Enviar" left={<Text>back</Text>} />)
    fireEvent(getByTestId('CustomHeaderLeftContent'), 'layout', layout(56))
    expect(getByTestId('CustomHeaderRight')).toHaveStyle({ width: 56 })
  })

  it('renders a custom title element as given', () => {
    const { getByText, queryByTestId } = render(<CustomHeader title={<Text>custom</Text>} />)
    expect(getByText('custom')).toBeTruthy()
    expect(queryByTestId('CustomHeaderTitle')).toBeNull()
  })
})
