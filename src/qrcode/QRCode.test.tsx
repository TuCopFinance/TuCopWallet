import Clipboard from '@react-native-clipboard/clipboard'
import { fireEvent, render, within } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { QrScreenEvents } from 'src/analytics/Events'
import { showToast } from 'src/components/showToast'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import QRCode from 'src/qrcode/QRCode'
import { Actions } from 'src/send/actions'
import { createMockStore } from 'test/utils'

jest.mock('src/components/showToast')
jest.mock('src/fiatExchanges/rampEntry')

const ADDRESS = '0x0000000000000000000000000000000000007e57'

function renderQR(name: string | undefined = 'username') {
  const store = createMockStore({
    web3: { account: ADDRESS },
    account: { name },
  })
  store.dispatch = jest.fn()
  const onPressCopy = jest.fn()
  const qrSvgRef = { current: 'svg' } as any
  const tree = render(
    <Provider store={store}>
      <QRCode qrSvgRef={qrSvgRef} onPressCopy={onPressCopy} />
    </Provider>
  )
  return { store, onPressCopy, ...tree }
}

describe('QRCode (Recibir)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the QR, the name and the full address', () => {
    const { getByTestId, getByText } = renderQR()
    expect(getByTestId('styledQRCode')).toBeTruthy()
    expect(getByTestId('displayName')).toHaveTextContent('username')
    expect(getByTestId('address')).toHaveTextContent(ADDRESS)
    expect(getByText('receiveFlow.addressLabel')).toBeTruthy()
    expect(getByText('receiveFlow.whoCanSend')).toBeTruthy()
  })

  it('hides the name when it has not been set', () => {
    const { queryByTestId } = renderQR('')
    expect(queryByTestId('displayName')).toBeFalsy()
  })

  it('copies the address and shows the copied toast', () => {
    const { getByTestId, onPressCopy } = renderQR()
    fireEvent.press(getByTestId('copyButton'))
    expect(onPressCopy).toHaveBeenCalled()
    expect(Clipboard.setString).toHaveBeenCalledWith(ADDRESS)
    expect(showToast).toHaveBeenCalledWith({
      title: 'receiveFlow.copiedTitle',
      message: 'receiveFlow.copiedBody',
    })
  })

  it('shares the QR with the address as text', () => {
    const { getByTestId, store } = renderQR()
    fireEvent.press(getByTestId('QRCode/Share'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(QrScreenEvents.qr_screen_share_address)
    expect(store.dispatch).toHaveBeenCalledWith({
      type: Actions.QRCODE_SHARE,
      qrCodeSvg: 'svg',
      message: `receiveFlow.shareMessage, {"address":"${ADDRESS}"}`,
    })
  })

  it('links to receiving from an exchange and to Recargar', () => {
    const { getByTestId } = renderQR()
    fireEvent.press(getByTestId('QRCode/FromExchange'))
    expect(navigate).toHaveBeenCalledWith(Screens.ReceiveFromExchange)
    fireEvent.press(getByTestId('QRCode/Recargar'))
    expect(navigateToDeposit).toHaveBeenCalled()
  })

  it('gives each button half of the row on short screens so both stay on screen', () => {
    const rn = jest.requireActual('react-native')
    const spy = jest
      .spyOn(rn, 'useWindowDimensions')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 })
    const { getByTestId } = renderQR()
    for (const [slot, button] of [
      ['QRCode/ShareSlot', 'QRCode/Share'],
      ['QRCode/CopySlot', 'copyButton'],
    ]) {
      expect(getByTestId(slot)).toHaveStyle({ flex: 1 })
      expect(within(getByTestId(slot)).getByTestId(button)).toBeTruthy()
    }
    spy.mockRestore()
  })
})
