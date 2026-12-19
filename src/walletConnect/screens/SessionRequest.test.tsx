import { WalletKitTypes } from '@reown/walletkit'
import { fireEvent, render } from '@testing-library/react-native'
import { buildApprovedNamespaces, getSdkError } from '@walletconnect/utils'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import { acceptSession, denySession } from 'src/walletConnect/actions'
import { SupportedActions, SupportedEvents } from 'src/walletConnect/constants'
import SessionRequest from 'src/walletConnect/screens/SessionRequest'
import { createMockStore } from 'test/utils'
import { mockAccount } from 'test/values'

describe(SessionRequest, () => {
  const pendingSession: WalletKitTypes.EventArguments['session_proposal'] = {
    id: 1690539550772665,
    params: {
      id: 1690539550772665,
      pairingTopic: 'b655eac1cf0cc18780a1c6503d7395f633b3d10791b7a628d9602d10b2fe3f26',
      expiryTimestamp: 1690539851,
      requiredNamespaces: {
        eip155: {
          methods: ['eth_sendTransaction', 'personal_sign'],
          chains: ['eip155:1', 'eip155:42220'],
          events: ['chainChanged', 'accountsChanged'],
        },
      },
      optionalNamespaces: {},
      relays: [
        {
          protocol: 'irn',
        },
      ],
      proposer: {
        publicKey: 'd0d67fc544702f5b354130b0776801584e8eeabe208ab3e32ad438fd12e6063b',
        metadata: {
          description: 'React App for WalletConnect',
          url: 'https://react-app.walletconnect.com',
          icons: ['https://avatars.githubusercontent.com/u/37784886'],
          name: 'React App',
          verifyUrl: 'https://verify.walletconnect.com',
        },
      },
    },
    verifyContext: {
      verified: {
        verifyUrl: 'https://verify.walletconnect.com',
        validation: 'VALID',
        origin: 'https://react-app.walletconnect.com',
      },
    },
  }

  const namespacesToApprove = buildApprovedNamespaces({
    proposal: pendingSession.params,
    supportedNamespaces: {
      eip155: {
        chains: ['eip155:1', 'eip155:42220'],
        methods: Object.values(SupportedActions) as string[],
        events: Object.values(SupportedEvents) as string[],
        accounts: [`eip155:1:${mockAccount}`, `eip155:42220:${mockAccount}`],
      },
    },
  })

  const supportedChains = ['eip155:42220']

  const store = createMockStore({})

  beforeEach(() => {
    store.clearActions()
  })

  function renderRequest(namespaces: typeof namespacesToApprove | null) {
    return render(
      <Provider store={store}>
        <SessionRequest
          version={2}
          pendingSession={pendingSession}
          namespacesToApprove={namespaces}
          supportedChains={supportedChains}
        />
      </Provider>
    )
  }

  describe('new session', () => {
    it('renders the permission sheet without address or networks', () => {
      const { getByText, queryByText, queryByTestId } = renderRequest(namespacesToApprove)

      expect(getByText('connectedApps.request.title, {"dappName":"React App"}')).toBeTruthy()
      expect(getByText('react-app.walletconnect.com')).toBeTruthy()
      expect(getByText('connectedApps.request.body')).toBeTruthy()
      expect(getByText('connectedApps.request.connect')).toBeTruthy()
      expect(getByText('connectedApps.request.reject')).toBeTruthy()
      expect(queryByTestId('SessionRequest/NetworkChips')).toBeNull()
      expect(queryByText(mockAccount.toLowerCase())).toBeNull()
    })

    it('dispatches the correct action on press connect', () => {
      const { getByText } = renderRequest(namespacesToApprove)

      fireEvent.press(getByText('connectedApps.request.connect'))
      expect(store.getActions()).toEqual([acceptSession(pendingSession, namespacesToApprove)])
    })

    it('rejects once on press do not connect', () => {
      const { getByTestId, unmount } = renderRequest(namespacesToApprove)

      fireEvent.press(getByTestId('WalletConnectSessionRequest/Reject'))
      unmount()
      expect(store.getActions()).toEqual([
        denySession(pendingSession, getSdkError('USER_REJECTED')),
      ])
    })

    it('dispatches the correct action on dismiss bottom sheet', () => {
      const { unmount } = renderRequest(namespacesToApprove)

      unmount()
      expect(store.getActions()).toEqual([
        denySession(pendingSession, getSdkError('USER_REJECTED')),
      ])
    })
  })

  describe('no namespace to approve', () => {
    it('shows the blocking status with a close button', () => {
      const { getByText, queryByText } = renderRequest(null)

      expect(getByText('connectedApps.unsupported.title')).toBeTruthy()
      expect(getByText('connectedApps.unsupported.body, {"dappName":"React App"}')).toBeTruthy()
      expect(queryByText('connectedApps.request.connect')).toBeNull()
      expect(queryByText(mockAccount.toLowerCase())).toBeNull()
    })

    it('dispatches the correct action on press close', () => {
      const { getByText } = renderRequest(null)

      fireEvent.press(getByText('close'))
      expect(store.getActions()).toEqual([
        denySession(pendingSession, getSdkError('UNSUPPORTED_NAMESPACE_KEY')),
      ])
    })
  })
})
