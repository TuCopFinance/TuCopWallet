import { render, renderHook } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { emptyHeader, headerWithBackButton } from 'src/navigator/Headers'
import { CUSTOM_HEADER_HEIGHT } from 'src/components/header/CustomHeader'
import StackHeader, { useStackHeaderHeight } from 'src/navigator/StackHeader'
import Colors from 'src/styles/colors'

let mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => mockInsets,
}))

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
  it('draws the gray2 hairline only when the screen asks for it', () => {
    const flat = (options: Record<string, unknown>) =>
      StyleSheet.flatten(renderHeader(options).getByTestId('StackHeader/TestScreen').props.style)
    expect(flat({ headerShadowVisible: false }).borderBottomWidth).toBeUndefined()
    expect(flat({}).borderBottomWidth).toBeUndefined()
    expect(flat({ headerShadowVisible: true })).toMatchObject({
      borderBottomWidth: 1,
      borderBottomColor: Colors.gray2,
    })
  })

  it('takes only the bottom gap from headerStyle', () => {
    const style = StyleSheet.flatten(
      renderHeader({ headerStyle: { backgroundColor: 'red', paddingBottom: 8 } }).getByTestId(
        'StackHeader/TestScreen'
      ).props.style
    )
    expect(style.paddingBottom).toBe(8)
    expect(style.backgroundColor).toBe(Colors.white)
  })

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

  it('has a white background, or a clear one when transparent', () => {
    const solid = renderHeader({ headerTitle: 'A' })
    expect(
      StyleSheet.flatten(solid.getByTestId('StackHeader/TestScreen').props.style).backgroundColor
    ).toBe('#FFFFFF')
    solid.unmount()
    const floating = renderHeader({ headerTitle: 'A', headerTransparent: true })
    const style = StyleSheet.flatten(floating.getByTestId('StackHeader/TestScreen').props.style)
    expect(style.position).toBeUndefined()
    expect(style.backgroundColor).toBe('transparent')
  })

  it('gives screens the status bar plus the header row as header height, without native measuring', () => {
    mockInsets = { top: 62, right: 0, bottom: 34, left: 0 }
    const { result } = renderHook(() => useStackHeaderHeight())
    expect(result.current).toBe(62 + CUSTOM_HEADER_HEIGHT)
  })
})
