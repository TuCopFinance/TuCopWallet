import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { closeSession } from 'src/walletConnect/actions'
import SessionDetail from 'src/walletConnect/screens/SessionDetail'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

const session = {
  topic: 'topic1',
  peer: {
    metadata: { name: 'Some Dapp', url: 'https://somedapp.xyz', icons: [], description: '' },
  },
} as any

function renderDetail(sessions: any[]) {
  const store = createMockStore({ walletConnect: { sessions } })
  const tree = render(
    <Provider store={store}>
      <SessionDetail
        {...getMockStackScreenProps(Screens.WalletConnectSessionDetail, { topic: 'topic1' })}
      />
    </Provider>
  )
  return { ...tree, store }
}

describe('SessionDetail', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('disconnects after confirming and returns to the list with a notice', () => {
    const { getByText, getByTestId, store } = renderDetail([session])
    expect(getByText('connectedApps.detail.cannotMove')).toBeTruthy()

    fireEvent.press(getByTestId('WalletConnectSessionDetail/Disconnect'))
    fireEvent.press(getByTestId('WalletConnectSessionDetail/Dialog/SecondaryAction'))

    expect(store.getActions()).toEqual([closeSession(session)])
    expect(navigate).toHaveBeenCalledWith(Screens.WalletConnectSessions, {
      notice: { kind: 'disconnected', dappName: 'Some Dapp' },
    })
  })

  it('keeps the app connected from the dialog', () => {
    const { getByTestId, store } = renderDetail([session])
    fireEvent.press(getByTestId('WalletConnectSessionDetail/Disconnect'))
    fireEvent.press(getByTestId('WalletConnectSessionDetail/Dialog/PrimaryAction'))
    expect(store.getActions()).toEqual([])
  })

  it('goes back when the app is no longer connected', () => {
    renderDetail([])
    expect(navigateBack).toHaveBeenCalled()
  })
})
