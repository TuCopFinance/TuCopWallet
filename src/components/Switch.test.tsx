import { render } from '@testing-library/react-native'
import * as React from 'react'
import { Platform, StyleSheet } from 'react-native'
import Switch from 'src/components/Switch'
import colors from 'src/styles/colors'

function nativeProps(element: ReturnType<typeof render>, testID: string): Record<string, any> {
  const props = element.getByTestId(testID).props
  return { ...props, style: StyleSheet.flatten(props.style) ?? {} }
}

describe('Switch', () => {
  const originalOS = Platform.OS
  const originalVersion = Platform.Version

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true })
    Object.defineProperty(Platform, 'Version', { value: originalVersion, configurable: true })
  })

  function asIos(version: string) {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true })
    Object.defineProperty(Platform, 'Version', { value: version, configurable: true })
  }

  it('leaves the thumb to iOS and paints the gray2 off track before iOS 26', () => {
    asIos('18.4')
    const props = nativeProps(render(<Switch testID="s" value={false} />), 's')
    expect(props.thumbTintColor).toBeUndefined()
    expect(props.onTintColor).toBe(colors.primary)
    expect(props.style).toMatchObject({ width: 51, height: 31, backgroundColor: colors.gray2 })
  })

  it('on iOS 26 paints no box behind the switch and gives it its native slot', () => {
    asIos('26.5')
    const props = nativeProps(render(<Switch testID="s" value={true} />), 's')
    expect(props.thumbTintColor).toBeUndefined()
    expect(props.onTintColor).toBe(colors.primary)
    expect(props.style).toMatchObject({ width: 63, height: 28 })
    expect(props.style.backgroundColor).toBeUndefined()
  })

  it('keeps the caller style on top', () => {
    asIos('26.5')
    const props = nativeProps(
      render(<Switch testID="s" value={false} style={{ marginRight: 8 }} />),
      's'
    )
    expect(props.style).toMatchObject({ width: 63, height: 28, marginRight: 8 })
  })
})
