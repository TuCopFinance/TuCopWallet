import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { navigateBack } from 'src/navigator/NavigationService'
import NotAuthorizedView from 'src/qrcode/NotAuthorizedView'

describe('NotAuthorizedView', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('offers settings and pasting an address', () => {
    const onPasteAddress = jest.fn()
    const { getByTestId, getByText, queryByTestId } = render(
      <NotAuthorizedView onPasteAddress={onPasteAddress} />
    )
    expect(getByText('cameraNotAuthorizedTitle')).toBeTruthy()
    expect(getByTestId('NotAuthorizedView/OpenSettings')).toHaveTextContent(
      'sendFlow.scan.openSettings'
    )
    fireEvent.press(getByTestId('NotAuthorizedView/PasteAddress'))
    expect(onPasteAddress).toHaveBeenCalledTimes(1)
    expect(queryByTestId('NotAuthorizedView/GoBack')).toBeFalsy()
  })

  it('goes back when pasting is not offered', () => {
    const { getByTestId } = render(<NotAuthorizedView />)
    fireEvent.press(getByTestId('NotAuthorizedView/GoBack'))
    expect(navigateBack).toHaveBeenCalledTimes(1)
  })
})
