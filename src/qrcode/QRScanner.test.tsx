import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import QRScanner from 'src/qrcode/QRScanner'

jest.mock('react-native-camera', () => {
  const { createElement } = require('react')
  const { View } = require('react-native')
  const RNCamera = ({ children }: { children?: unknown }) =>
    createElement(View, { testID: 'RNCamera' }, children)
  RNCamera.Constants = {
    Type: { back: 'back' },
    BarCodeType: { qr: 'qr' },
    FlashMode: { auto: 'auto' },
    AutoFocus: { on: 'on' },
  }
  return { RNCamera }
})

describe('QRScanner', () => {
  it('shows the help text and the paste button', () => {
    const onPasteAddress = jest.fn()
    const { getByTestId, queryByTestId } = render(
      <QRScanner onQRCodeDetected={jest.fn()} onPasteAddress={onPasteAddress} />
    )
    expect(getByTestId('CameraScanInfo')).toHaveTextContent('cameraScanInfo')
    expect(queryByTestId('QRScanner/Invalid')).toBeFalsy()
    fireEvent.press(getByTestId('QRScanner/PasteAddress'))
    expect(onPasteAddress).toHaveBeenCalledTimes(1)
  })

  it('shows the invalid code notice in place of the help text', () => {
    const { getByTestId, queryByTestId } = render(
      <QRScanner onQRCodeDetected={jest.fn()} invalidCode />
    )
    expect(getByTestId('QRScanner/Invalid')).toHaveTextContent(/sendFlow.scan.invalidTitle/)
    expect(queryByTestId('CameraScanInfo')).toBeFalsy()
    expect(queryByTestId('QRScanner/PasteAddress')).toBeFalsy()
  })
})
