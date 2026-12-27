import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import Sessions from 'src/walletConnect/screens/Sessions'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/statsig')

const session = {
  topic: 'topic1',
  peer: {
    metadata: {
      name: 'Some Dapp',
      url: 'https://app.somedapp.xyz/path',
      icons: [],
      description: '',
    },
  },
} as any

function renderSessions(
  sessions: any[],
  params?: { notice?: { kind: 'connected' | 'disconnected'; dappName: string } },
  connected = true
) {
  const store = createMockStore({
    walletConnect: { sessions },
    networkInfo: { connected },
  })
  return render(
    <Provider store={store}>
      <Sessions {...getMockStackScreenProps(Screens.WalletConnectSessions, params)} />
    </Provider>
  )
}

describe('Sessions', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the empty state with a scan button', () => {
    const { getByTestId, getByText } = renderSessions([])
    expect(getByText('connectedApps.empty.title')).toBeTruthy()
    fireEvent.press(getByTestId('WalletConnectSessions/Scan'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRScanner })
  })

  it('has a title', () => {
    expect(Sessions.navigationOptions().headerTitle).toBe('settingsMenu.connectedApps')
  })

  it('lists the apps and opens the detail', () => {
    const { getByText, getByTestId } = renderSessions([session])
    expect(getByText('Some Dapp')).toBeTruthy()
    expect(getByText('app.somedapp.xyz')).toBeTruthy()
    fireEvent.press(getByTestId('WalletConnectSessions/Row/topic1'))
    expect(navigate).toHaveBeenCalledWith(Screens.WalletConnectSessionDetail, { topic: 'topic1' })
  })

  it('offers no new connection when connections are off, and keeps the connected apps', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const empty = renderSessions([])
    expect(empty.queryByTestId('WalletConnectSessions/Scan')).toBeNull()
    expect(empty.getByText('systemNotices.connectionsOff.title')).toBeTruthy()

    const { getByTestId, queryByTestId } = renderSessions([session])
    expect(queryByTestId('WalletConnectSessions/ConnectAnother')).toBeNull()
    fireEvent.press(getByTestId('WalletConnectSessions/Row/topic1'))
    expect(navigate).toHaveBeenCalledWith(Screens.WalletConnectSessionDetail, { topic: 'topic1' })
    jest.mocked(getFeatureGate).mockReturnValue(true)
  })

  it('shows the notice it was opened with', () => {
    const { getByText } = renderSessions([session], {
      notice: { kind: 'disconnected', dappName: 'Other Dapp' },
    })
    expect(
      getByText('connectedApps.notice.disconnected.title, {"dappName":"Other Dapp"}')
    ).toBeTruthy()
  })

  it('shows the offline state', () => {
    const { getByTestId } = renderSessions([session], undefined, false)
    expect(getByTestId('WalletConnectSessions/Offline')).toBeTruthy()
  })
})
