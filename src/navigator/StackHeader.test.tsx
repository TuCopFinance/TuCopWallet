import { render } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { emptyHeader, headerWithBackButton } from 'src/navigator/Headers'
import StackHeader from 'src/navigator/StackHeader'

function renderHeader(options: Record<string, unknown>, canGoBack = true) {
  const props = {
    options,
    back: canGoBack ? { title: 'prev', href: undefined } : undefined,
    route: { key: 'r-1', name: 'TestScreen' },
    navigation: {},
  } as any
  return render(<StackHeader {...props} />)
}

describe('StackHeader', () => {
  it('is the header of every screen built on emptyHeader', () => {
    expect(emptyHeader.header).toBeDefined()
    expect(headerWithBackButton.header).toBe(emptyHeader.header)
  })

  it('shows a string title and the header buttons inside the 16pt screen margin', () => {
    const { getByText, getByTestId } = renderHeader({
      headerTitle: 'Recargar',
      headerLeft: () => <Text>left</Text>,
      headerRight: () => <Text>right</Text>,
    })
    expect(getByText('Recargar')).toBeTruthy()
    expect(getByText('left')).toBeTruthy()
    expect(getByText('right')).toBeTruthy()
    const row = getByTestId('StackHeader/TestScreen').children[0] as any
    expect(StyleSheet.flatten(row.props.style).paddingHorizontal).toBe(16)
  })

  it('renders a function title with the screen title as children', () => {
    const { getByText } = renderHeader({
      title: 'Oro',
      headerTitle: ({ children }: { children: string }) => <Text>{`T:${children}`}</Text>,
    })
    expect(getByText('T:Oro')).toBeTruthy()
  })

  it('tells headerLeft whether the screen can go back', () => {
    const headerLeft = jest.fn(() => null)
    renderHeader({ headerLeft }, false)
    expect(headerLeft).toHaveBeenCalledWith(expect.objectContaining({ canGoBack: false }))
  })

  it('has a white background, or floats over the screen when transparent', () => {
    const solid = renderHeader({ headerTitle: 'A' })
    expect(
      StyleSheet.flatten(solid.getByTestId('StackHeader/TestScreen').props.style).backgroundColor
    ).toBe('#FFFFFF')
    solid.unmount()
    const floating = renderHeader({ headerTitle: 'A', headerTransparent: true })
    const style = StyleSheet.flatten(floating.getByTestId('StackHeader/TestScreen').props.style)
    expect(style.position).toBe('absolute')
    expect(style.backgroundColor).toBe('transparent')
  })
})
