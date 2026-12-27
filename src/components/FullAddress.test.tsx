import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import FullAddress, { fitAddressFontSize, HEX_CHAR_WIDTH_EM } from 'src/components/FullAddress'

const ADDRESS = '0x2f4acd1b5e7a49c0a8f3d6b2e9c1f0a7d4b6e8f1'

describe('fitAddressFontSize', () => {
  it.each([
    [288, 1],
    [288, 1.3],
    [343, 1],
    [343, 1.5],
    [370, 2],
  ])('fits 42 characters in %i pt at text scale %s', (width, fontScale) => {
    const size = fitAddressFontSize(42, width, 16, fontScale)
    expect(42 * HEX_CHAR_WIDTH_EM * size).toBeLessThanOrEqual(width)
    expect(size).toBeLessThanOrEqual(16 * Math.min(fontScale, 1.5))
  })

  it('keeps the style size when there is room', () => {
    expect(fitAddressFontSize(42, 600, 14, 1)).toBe(14)
  })

  it('grows with the text scale up to the body cap when there is room', () => {
    expect(fitAddressFontSize(42, 2000, 14, 1.3)).toBeCloseTo(18.2)
    expect(fitAddressFontSize(42, 2000, 14, 3)).toBeCloseTo(21)
  })

  it('uses the style size before the first layout', () => {
    expect(fitAddressFontSize(42, 0, 16, 1)).toBe(16)
  })
})

describe('FullAddress', () => {
  it('shows the whole address on one line, sized to the measured width', () => {
    const { getByTestId, getByText } = render(
      <FullAddress address={ADDRESS} emphasizeEnds testID="address" />
    )
    fireEvent(getByTestId('address/Box'), 'layout', {
      nativeEvent: { layout: { width: 288, height: 20, x: 0, y: 0 } },
    })
    const text = getByTestId('address')
    expect(text.props.numberOfLines).toBe(1)
    expect(text.props.allowFontScaling).toBe(false)
    expect(text).toHaveStyle({ fontSize: fitAddressFontSize(42, 288, 16, 1) })
    expect(getByText('0x2f4a')).toBeTruthy()
    expect(getByText('e8f1')).toBeTruthy()
  })
})
