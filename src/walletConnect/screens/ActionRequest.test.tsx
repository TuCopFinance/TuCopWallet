import Clipboard from '@react-native-clipboard/clipboard'
import { WalletKitTypes } from '@reown/walletkit'
import { fireEvent, render, within } from '@testing-library/react-native'
import { SessionTypes } from '@walletconnect/types'
import { getSdkError } from '@walletconnect/utils'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import { ActiveDapp, DappSection } from 'src/dapps/types'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import {
  acceptRequest as acceptRequestV2,
  denyRequest as denyRequestV2,
} from 'src/walletConnect/actions'
import ActionRequest from 'src/walletConnect/screens/ActionRequest'
import { createMockStore } from 'test/utils'
import {
  mockAccount,
  mockAccount2,
  mockCeloTokenId,
  mockCusdAddress,
  mockCusdTokenId,
  mockTokenBalances,
} from 'test/values'
import { Address, encodeFunctionData, erc20Abi, maxUint256 } from 'viem'

jest.mock('src/fiatExchanges/rampEntry', () => ({ navigateToDeposit: jest.fn() }))

describe('ActionRequest with WalletConnect V2', () => {
  const v2Session: SessionTypes.Struct = {
    expiry: 1670411909,
    self: {
      metadata: {
        icons: ['https://example.com/favicon.ico'],
        description: 'A mobile payments wallet that works worldwide',
        name: 'App Name',
        url: 'https://example.com/',
      },
      publicKey: 'b991206845c62280479fd1f24087e9c6f0df3921b5f9d94f4619fbf995a81149',
    },
    relay: {
      protocol: 'irn',
    },
    peer: {
      metadata: {
        name: 'WalletConnect Example',
        description: '',
        icons: [],
        url: 'https://react-app.walletconnect.com',
      },
      publicKey: '3c78ff702b703e873a90a9619598effa0e3b01deb977cb277d3b0eecff3a0320',
    },
    controller: 'b991206845c62280479fd1f24087e9c6f0df3921b5f9d94f4619fbf995a81149',
    namespaces: {
      eip155: {
        accounts: ['eip155:42220:0x047154ac4d7e01b1dc9ddeea9e8996b57895a747'],
        methods: [
          'eth_sendTransaction',
          'eth_signTransaction',
          'eth_sign',
          'personal_sign',
          'eth_signTypedData',
        ],
        events: ['chainChanged', 'accountsChanged'],
      },
    },
    acknowledged: true,
    topic: 'd8afe1f5c3efa38bbb62c68005f572a7218afcd48703e4b02bdc5df2549ac5b5',
    pairingTopic: '20eca0383221cb6feb7af40d06d5cdd867965dd885e9ad36fb4540d9cc25267b',
    requiredNamespaces: {
      eip155: {
        methods: [
          'eth_sendTransaction',
          'eth_signTransaction',
          'eth_sign',
          'personal_sign',
          'eth_signTypedData',
        ],
        chains: ['eip155:42220'],
        events: ['chainChanged', 'accountsChanged'],
      },
    },
    optionalNamespaces: {},
    scopedProperties: {},
  }

  const pendingAction: WalletKitTypes.EventArguments['session_request'] = {
    id: 1669810746892321,
    topic: 'd8afe1f5c3efa38bbb62c68005f572a7218afcd48703e4b02bdc5df2549ac5b5',
    params: {
      chainId: 'eip155:42220',
      request: {
        method: 'personal_sign',
        params: [
          '0x4d65737361676520746f207369676e', // hex of 'Message to sign'
          '0x047154ac4d7e01b1dc9ddeea9e8996b57895a747',
        ],
      },
    },
    verifyContext: {
      verified: {
        origin: '',
        validation: 'UNKNOWN',
        verifyUrl: '',
      },
    },
  }

  const sendTransactionAction = {
    ...pendingAction,
    params: {
      ...pendingAction.params,
      request: {
        ...pendingAction.params.request,
        method: 'eth_sendTransaction',
      },
    },
  }

  const preparedTransaction: SerializableTransactionRequest = {
    from: mockAccount,
    to: mockAccount2,
    data: '0xTEST',
    nonce: 100,
    maxFeePerGas: '12000000000',
    maxPriorityFeePerGas: '2000000000',
    gas: '100000',
    _baseFeePerGas: '5000000000',
  }

  const supportedChains = ['eip155:42220']

  describe('eth_sendTransaction', () => {
    const transferAmount = BigInt('2500000000000000000')
    const transferData = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [mockAccount2 as Address, transferAmount],
    })
    const transferTransaction: SerializableTransactionRequest = {
      ...preparedTransaction,
      to: mockCusdAddress as Address,
      data: transferData,
    }
    const store = createMockStore({
      walletConnect: {
        sessions: [v2Session as any],
      },
      tokens: {
        tokenBalances: {
          [mockCusdTokenId]: { ...mockTokenBalances[mockCusdTokenId], balance: '10' },
          [mockCeloTokenId]: { ...mockTokenBalances[mockCeloTokenId], balance: '10' },
        },
      },
    })

    function renderSend(props: Partial<React.ComponentProps<typeof ActionRequest>>) {
      return render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={sendTransactionAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
            {...props}
          />
        </Provider>
      )
    }

    beforeEach(() => {
      store.clearActions()
    })

    it('shows the recharge option when there is not enough for the fee', () => {
      const { getByText, getByTestId, queryByText } = renderSend({ hasInsufficientGasFunds: true })

      // The raw request is not a readable transfer, so it is not called a payment
      expect(
        getByText('dappRequest.operation.title, {"dappName":"WalletConnect Example"}')
      ).toBeTruthy()
      expect(getByText('dappRequest.noFee.body, {"tokenName":"CELO"}')).toBeTruthy()
      expect(queryByText('allow')).toBeFalsy()

      fireEvent.press(getByTestId('WalletConnectActionRequest/Reject'))
      expect(store.getActions()).toEqual([
        denyRequestV2(sendTransactionAction, getSdkError('USER_REJECTED')),
      ])
    })

    it('opens the recharge flow after rejecting the request', () => {
      const { getByText, unmount } = renderSend({ hasInsufficientGasFunds: true })

      fireEvent.press(getByText('tabHome.addCOPm'))
      expect(store.getActions()).toEqual([
        denyRequestV2(sendTransactionAction, getSdkError('USER_REJECTED')),
      ])
      expect(navigateToDeposit).not.toHaveBeenCalled()
      unmount()
      expect(navigateToDeposit).toHaveBeenCalled()
    })

    it("shows the failure if the transaction couldn't be prepared", () => {
      const { getByText, getByTestId, queryByText } = renderSend({
        preparedTransaction: undefined,
        prepareTransactionErrorMessage: 'execution reverted',
      })

      expect(getByText('dappRequest.failed.title')).toBeTruthy()
      expect(
        getByText('dappRequest.failed.body, {"dappName":"WalletConnect Example"}')
      ).toBeTruthy()
      expect(queryByText('execution reverted')).toBeFalsy()
      fireEvent.press(getByTestId('WalletConnectRequest/TechDetailsToggle'))
      expect(getByText('execution reverted')).toBeTruthy()
      expect(queryByText('allow')).toBeFalsy()

      fireEvent.press(getByText('close'))
      expect(store.getActions()).toEqual([
        denyRequestV2(sendTransactionAction, getSdkError('USER_REJECTED')),
      ])
    })

    it('reviews a token transfer and accepts it with its amount', () => {
      const { getByText, getByTestId, queryByText } = renderSend({
        preparedTransaction: transferTransaction,
      })

      expect(getByText('dappRequest.pay.title, {"dappName":"WalletConnect Example"}')).toBeTruthy()
      expect(getByText('2.50 assets.dollars')).toBeTruthy()
      expect(getByText(mockAccount2)).toBeTruthy()
      expect(getByText('≈ 0.0007 CELO')).toBeTruthy()
      // The fee is paid in another token, so there is no total
      expect(queryByText('dappRequest.pay.total')).toBeFalsy()

      fireEvent.press(getByTestId('WalletConnectRequest/TechDetailsToggle'))
      expect(
        within(getByTestId('WalletConnectRequest/ActionRequestPayload/Value')).getByText(
          JSON.stringify(transferTransaction)
        )
      ).toBeTruthy()

      fireEvent.press(getByText('dappRequest.pay.send, {"amount":"2.50 assets.dollars"}'))
      expect(store.getActions()).toEqual([
        acceptRequestV2(sendTransactionAction, transferTransaction, '2.50 assets.dollars'),
      ])
    })

    it('shows a total when the fee is paid in the sent token', () => {
      const { getByText, getAllByText } = renderSend({
        preparedTransaction: { ...preparedTransaction, data: '0x', value: '1000000000000000000' },
      })

      expect(getByText(mockAccount2)).toBeTruthy()
      expect(getByText('dappRequest.pay.total')).toBeTruthy()
      // Amount and total (1 + 0.0007 fee) both round to two decimals
      expect(getAllByText('1.00 CELO')).toHaveLength(2)
      expect(getByText('dappRequest.pay.from, {"tokenName":"CELO"}')).toBeTruthy()
    })

    it('calls an unreadable transaction an operation, not a payment', () => {
      const { getByText, queryByText } = renderSend({ preparedTransaction })

      expect(
        getByText('dappRequest.operation.title, {"dappName":"WalletConnect Example"}')
      ).toBeTruthy()
      expect(queryByText('dappRequest.pay.title, {"dappName":"WalletConnect Example"}')).toBeFalsy()
      expect(getByText('dappRequest.pay.amountUnknown')).toBeTruthy()
      fireEvent.press(getByText('dappRequest.operation.confirm'))
      expect(store.getActions()).toEqual([
        acceptRequestV2(sendTransactionAction, preparedTransaction, undefined),
      ])
    })

    it('warns about a token approval with its spender and amount', () => {
      const approveTransaction = {
        ...preparedTransaction,
        to: mockCusdAddress as Address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [mockAccount2 as Address, transferAmount],
        }),
      }
      const { getByText, getByTestId, queryByTestId } = renderSend({
        preparedTransaction: approveTransaction,
      })

      expect(
        getByText('dappRequest.operation.title, {"dappName":"WalletConnect Example"}')
      ).toBeTruthy()
      expect(
        within(getByTestId('WalletConnectActionRequest/Approval')).getByText(
          `dappRequest.allowance.warning, {"spender":"${mockAccount2}","what":"dappRequest.allowance.upTo, {\\"amount\\":\\"2.50 assets.dollars\\"}"}`
        )
      ).toBeTruthy()
      expect(queryByTestId('WalletConnectActionRequest/AmountUnknown')).toBeFalsy()
      expect(getByText('dappRequest.operation.confirm')).toBeTruthy()
    })

    it('says an unlimited approval covers the whole balance', () => {
      const approveTransaction = {
        ...preparedTransaction,
        to: mockCusdAddress as Address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [mockAccount2 as Address, maxUint256],
        }),
      }
      const { getByTestId } = renderSend({ preparedTransaction: approveTransaction })

      expect(
        within(getByTestId('WalletConnectActionRequest/Approval')).getByText(
          `dappRequest.allowance.warning, {"spender":"${mockAccount2}","what":"dappRequest.allowance.all, {\\"tokenName\\":\\"assets.dollars\\"}"}`
        )
      ).toBeTruthy()
    })

    it('shows the native value sent with a contract call', () => {
      const { getByText, queryByTestId } = renderSend({
        preparedTransaction: { ...preparedTransaction, value: '2000000000000000000' },
      })

      expect(
        getByText('dappRequest.operation.title, {"dappName":"WalletConnect Example"}')
      ).toBeTruthy()
      expect(getByText('dappRequest.pay.amount')).toBeTruthy()
      expect(getByText('2.00 CELO')).toBeTruthy()
      expect(queryByTestId('WalletConnectActionRequest/AmountUnknown')).toBeFalsy()
      expect(getByText('dappRequest.operation.confirm')).toBeTruthy()
    })
  })

  describe('personal_sign', () => {
    const store = createMockStore({
      walletConnect: {
        sessions: [v2Session as any],
      },
    })

    beforeEach(() => {
      store.clearActions()
    })

    it('renders the correct elements', () => {
      const { getByText, getByTestId } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      expect(getByText('dappRequest.sign.title')).toBeTruthy()
      expect(getByText('dappRequest.sign.body, {"dappName":"WalletConnect Example"}')).toBeTruthy()
      expect(getByText('allow')).toBeTruthy()
      expect(getByText('dappRequest.reject')).toBeTruthy()
      fireEvent.press(getByTestId('WalletConnectRequest/TechDetailsToggle'))
      expect(
        within(getByTestId('WalletConnectRequest/ActionRequestPayload/Value')).getByText(
          'Message to sign'
        )
      ).toBeTruthy()
      expect(getByText('dappsDisclaimerUnlistedDapp')).toBeTruthy()
    })

    it('copies the request payload', () => {
      const { getByTestId } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      fireEvent.press(getByTestId('WalletConnectRequest/TechDetailsToggle'))
      fireEvent.press(getByTestId('WalletConnectRequest/ActionRequestPayload/Copy'))
      expect(Clipboard.setString).toHaveBeenCalledWith('Message to sign')
    })

    it('shows request details with raw string if message cannot be decoded', () => {
      pendingAction.params.request.params[0] = 'invalid hex'
      const { getByTestId } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      fireEvent.press(getByTestId('WalletConnectRequest/TechDetailsToggle'))
      expect(
        within(getByTestId('WalletConnectRequest/ActionRequestPayload/Value')).getByText(
          'invalid hex'
        )
      ).toBeTruthy()
    })

    it('shows request details with empty message', () => {
      pendingAction.params.request.params[0] = ''
      const { getByTestId } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      fireEvent.press(getByTestId('WalletConnectRequest/TechDetailsToggle'))
      expect(
        within(getByTestId('WalletConnectRequest/ActionRequestPayload/Value')).getByText(
          'action.emptyMessage'
        )
      ).toBeTruthy()
    })

    it('dispatches the correct action on press allow', () => {
      const { getByText } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      fireEvent.press(getByText('allow'))
      expect(store.getActions()).toEqual([acceptRequestV2(pendingAction)])
    })

    it('dispatches the correct action on dismiss bottom sheet', () => {
      const { unmount } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      unmount()
      expect(store.getActions()).toEqual([
        denyRequestV2(pendingAction, getSdkError('USER_REJECTED')),
      ])
    })
  })

  describe('eth_signTypedData_v4', () => {
    const store = createMockStore({
      walletConnect: {
        sessions: [v2Session as any],
      },
      tokens: { tokenBalances: mockTokenBalances },
    })

    beforeEach(() => {
      store.clearActions()
    })

    const typedDataAction = (typedData: object) => ({
      ...pendingAction,
      params: {
        ...pendingAction.params,
        request: {
          method: 'eth_signTypedData_v4',
          params: [mockAccount, JSON.stringify(typedData)],
        },
      },
    })

    const renderTyped = (action: WalletKitTypes.EventArguments['session_request']) =>
      render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={action}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

    it('never says the money does not move', () => {
      const action = typedDataAction({
        primaryType: 'Mail',
        domain: { name: 'Example' },
        message: { contents: 'Hello' },
      })
      const { getByText, queryByText, queryByTestId } = renderTyped(action)

      expect(
        getByText('dappRequest.signTyped.title, {"dappName":"WalletConnect Example"}')
      ).toBeTruthy()
      expect(
        getByText('dappRequest.signTyped.body, {"dappName":"WalletConnect Example"}')
      ).toBeTruthy()
      expect(queryByText('dappRequest.sign.title')).toBeFalsy()
      expect(queryByTestId('WalletConnectActionRequest/Permit')).toBeFalsy()

      fireEvent.press(getByText('dappRequest.reject'))
      expect(store.getActions()).toEqual([denyRequestV2(action, getSdkError('USER_REJECTED'))])
    })

    it('warns about an EIP-2612 permit with spender, token and amount', () => {
      const action = typedDataAction({
        primaryType: 'Permit',
        domain: { name: 'Dollar', verifyingContract: mockCusdAddress, chainId: 42220 },
        message: {
          owner: mockAccount,
          spender: mockAccount2,
          value: '2500000000000000000',
          nonce: 0,
          deadline: 1,
        },
      })
      const { getByTestId } = renderTyped(action)

      expect(
        within(getByTestId('WalletConnectActionRequest/Permit')).getByText(
          `dappRequest.allowance.warning, {"spender":"${mockAccount2}","what":"dappRequest.allowance.upTo, {\\"amount\\":\\"2.50 assets.dollars\\"}"}`
        )
      ).toBeTruthy()
    })

    it('warns about an unlimited Permit2 signature', () => {
      const action = typedDataAction({
        primaryType: 'PermitSingle',
        domain: { name: 'Permit2' },
        message: {
          details: {
            token: mockCusdAddress,
            amount: '1461501637330902918203684832716283019655932542975',
            expiration: 1,
            nonce: 0,
          },
          spender: mockAccount2,
          sigDeadline: 1,
        },
      })
      const { getByTestId } = renderTyped(action)

      expect(
        within(getByTestId('WalletConnectActionRequest/Permit')).getByText(
          `dappRequest.allowance.warning, {"spender":"${mockAccount2}","what":"dappRequest.allowance.all, {\\"tokenName\\":\\"assets.dollars\\"}"}`
        )
      ).toBeTruthy()
    })

    it('warns about a Permit2 batch transfer signature', () => {
      const unknownToken = '0x2222222222222222222222222222222222222222'
      const action = typedDataAction({
        primaryType: 'PermitBatchTransferFrom',
        domain: { name: 'Permit2' },
        message: {
          permitted: [
            { token: mockCusdAddress, amount: '1000000000000000000' },
            { token: unknownToken, amount: '5' },
          ],
          spender: mockAccount2,
          nonce: 0,
          deadline: 1,
        },
      })
      const { getByTestId } = renderTyped(action)

      expect(
        within(getByTestId('WalletConnectActionRequest/Permit')).getByText(
          `dappRequest.allowance.warning, {"spender":"${mockAccount2}","what":"dappRequest.allowance.upTo, {\\"amount\\":\\"1.00 assets.dollars\\"}, dappRequest.allowance.unknownToken, {\\"address\\":\\"${unknownToken}\\"}"}`
        )
      ).toBeTruthy()
    })

    it('names the contract when the permit token is unknown', () => {
      const unknownToken = '0x1111111111111111111111111111111111111111'
      const action = typedDataAction({
        primaryType: 'Permit',
        domain: { verifyingContract: unknownToken },
        message: { spender: mockAccount2, value: '1' },
      })
      const { getByTestId } = renderTyped(action)

      expect(
        within(getByTestId('WalletConnectActionRequest/Permit')).getByText(
          `dappRequest.allowance.warning, {"spender":"${mockAccount2}","what":"dappRequest.allowance.unknownToken, {\\"address\\":\\"${unknownToken}\\"}"}`
        )
      ).toBeTruthy()
    })
  })

  describe('displayed dapp name fallbacks', () => {
    const activeDapp: ActiveDapp = {
      id: 'someDappId',
      categories: ['someCategory'],
      iconUrl: '',
      name: 'someDappName',
      description: '',
      dappUrl: 'https://react-app.walletconnect.com',
      openedFrom: DappSection.All,
    }

    it('should use the name from activeDapp if the request domain matches', () => {
      const store = createMockStore({
        dapps: {
          dappsWebViewEnabled: true,
          activeDapp,
        },
        walletConnect: {
          sessions: [
            {
              ...v2Session,
              peer: {
                metadata: {
                  name: '',
                  description: '',
                  icons: [],
                  url: 'https://react-app.walletconnect.com/somePath',
                },
                publicKey: '',
              },
            } as any,
          ],
        },
      })

      const { getByText } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      expect(getByText('dappRequest.sign.title')).toBeTruthy()
      expect(getByText('dappRequest.sign.body, {"dappName":"someDappName"}')).toBeTruthy()
    })

    it("should use the payload domain if activeDapp doesn't match", () => {
      const store = createMockStore({
        dapps: {
          dappsWebViewEnabled: true,
          activeDapp,
        },
        walletConnect: {
          sessions: [
            {
              ...v2Session,
              peer: {
                metadata: {
                  name: '',
                  description: '',
                  icons: [],
                  url: 'https://some.dapp.com',
                },
                publicKey: '',
              },
            } as any,
          ],
        },
      })

      const { getByText } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      expect(getByText('dappRequest.sign.title')).toBeTruthy()
      expect(getByText('dappRequest.sign.body, {"dappName":"some.dapp.com"}')).toBeTruthy()
    })

    it('should display an empty fallback', () => {
      const store = createMockStore({
        dapps: {
          dappsWebViewEnabled: true,
          activeDapp,
        },
        walletConnect: {
          sessions: [
            {
              ...v2Session,
              peer: {
                metadata: {
                  name: '',
                  description: '',
                  icons: [],
                  url: '',
                },
                publicKey: '',
              },
            } as any,
          ],
        },
      })

      const { getByText } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={pendingAction}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      expect(getByText('dappRequest.sign.title')).toBeTruthy()
      expect(getByText('dappRequest.sign.body, {"dappName":""}')).toBeTruthy()
    })
  })

  describe('unsupported chain', () => {
    it.each(['eth_sendTransaction', 'eth_signTransaction'])(
      '%s: shows the blocking status if the chain is not supported',
      (method) => {
        const store = createMockStore({
          walletConnect: {
            sessions: [v2Session as any],
          },
        })
        const action = {
          ...pendingAction,
          params: {
            ...pendingAction.params,
            request: { ...pendingAction.params.request, method },
            chainId: 'eip155:123456', // unsupported chain
          },
        }

        const { getByText, queryByText } = render(
          <Provider store={store}>
            <ActionRequest
              version={2}
              pendingAction={action}
              supportedChains={supportedChains}
              hasInsufficientGasFunds={false}
              feeCurrenciesSymbols={['CELO']}
            />
          </Provider>
        )

        expect(getByText('connectedApps.unsupported.title')).toBeTruthy()
        expect(
          getByText('connectedApps.unsupported.body, {"dappName":"WalletConnect Example"}')
        ).toBeTruthy()
        expect(queryByText('allow')).toBeFalsy()
        fireEvent.press(getByText('close'))
        expect(store.getActions()).toEqual([
          denyRequestV2(action, getSdkError('UNSUPPORTED_CHAINS')),
        ])
      }
    )

    it('allows personal_sign on an unsupported chain', () => {
      const store = createMockStore({
        walletConnect: {
          sessions: [v2Session as any],
        },
      })

      const { getByText, queryByText } = render(
        <Provider store={store}>
          <ActionRequest
            version={2}
            pendingAction={{
              ...pendingAction,
              params: {
                ...pendingAction.params,
                request: {
                  ...pendingAction.params.request,
                  method: 'personal_sign',
                },
                chainId: 'eip155:1', // unsupported chain
              },
            }}
            supportedChains={supportedChains}
            hasInsufficientGasFunds={false}
            feeCurrenciesSymbols={['CELO']}
          />
        </Provider>
      )

      expect(getByText('dappRequest.sign.title')).toBeTruthy()
      expect(getByText('allow')).toBeTruthy()
      expect(queryByText('connectedApps.unsupported.title')).toBeFalsy()
    })
  })
})
