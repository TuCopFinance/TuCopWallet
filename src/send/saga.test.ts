import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import {
  EffectProviders,
  StaticProvider,
  dynamic,
  throwError,
} from 'redux-saga-test-plan/providers'
import { call } from 'redux-saga/effects'
import { Actions as AlertActions } from 'src/alert/actions'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { CeloExchangeEvents, SendEvents, TransactionEvents } from 'src/analytics/Events'
import { inFlightAdvance, inFlightFail } from 'src/lib/useTransactionInFlight/actions'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import {
  Actions,
  SendPaymentAction,
  sendPaymentFailure,
  sendPaymentSuccess,
} from 'src/send/actions'
import { sendPaymentSaga, settleBroadcastSendFlows } from 'src/send/saga'
import { addStandbyTransaction, transactionConfirmed } from 'src/transactions/slice'
import { NetworkId, TokenTransactionTypeV2, TransactionStatus } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import { lookupBroadcastTransaction, readLiveFeeCurrencyBalances } from 'src/viem/feeCurrencyAtSend'
import { ViemWallet } from 'src/viem/getLockableWallet'
import { getViemWallet } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import {
  UnlockResult,
  getConnectedAccount,
  getConnectedUnlockedAccount,
  unlockAccount,
} from 'src/web3/saga'
import { waitForMempoolCommit } from 'src/viem/saga'
import { createMockStore } from 'test/utils'
import {
  mockAccount,
  mockCeloAddress,
  mockCeloTokenId,
  mockCusdAddress,
  mockCusdTokenId,
  mockQRCodeRecipient,
} from 'test/values'
import { getTransactionCount } from 'viem/actions'

const mockNewTransactionContext = jest.fn()

jest.mock('src/transactions/types', () => {
  const originalModule = jest.requireActual('src/transactions/types')

  return {
    ...originalModule,
    newTransactionContext: (tag: string, description: string) =>
      mockNewTransactionContext(tag, description),
  }
})

jest.mock('src/web3/networkConfig', () => {
  const originalModule = jest.requireActual('src/web3/networkConfig')
  return {
    __esModule: true,
    ...originalModule,
    default: {
      ...originalModule.default,
      networkToNetworkId: {
        celo: 'celo-mainnet',
        ethereum: 'ethereum-mainnet',
      },
      defaultNetworkId: 'celo-mainnet',
    },
  }
})

const mockContext = { id: 'mock' }
mockNewTransactionContext.mockReturnValue(mockContext)

describe(sendPaymentSaga, () => {
  const amount = new BigNumber(10)
  const sendAction: SendPaymentAction = {
    type: Actions.SEND_PAYMENT,
    amount,
    tokenId: mockCusdTokenId,
    usdAmount: amount,
    recipient: mockQRCodeRecipient,
    fromModal: false,
    preparedTransaction: {
      from: '0xfrom',
      to: '0xto',
      data: '0xdata',
    },
  }
  const mockViemWallet = {
    account: { address: mockAccount },
    signTransaction: jest.fn(),
    sendRawTransaction: jest.fn(),
  } as any as ViemWallet
  const mockTxHash: `0x${string}` = '0x12345678901234'
  const mockTxReceipt = {
    status: 'success',
    transactionHash: mockTxHash,
    blockNumber: 123,
    gasUsed: BigInt(1e6),
    effectiveGasPrice: BigInt(1e9),
  }
  function createDefaultProviders() {
    const defaultProviders: (EffectProviders | StaticProvider)[] = [
      [call(getConnectedUnlockedAccount), mockAccount],
      [matchers.call.fn(getViemWallet), mockViemWallet],
      [matchers.call.fn(getTransactionCount), 10],
      [matchers.call.fn(waitForMempoolCommit), undefined],
      [matchers.call.fn(readLiveFeeCurrencyBalances), dynamic(({ args }: any) => args[1])],
      [matchers.call.fn(lookupBroadcastTransaction), 'not-found'],
      [matchers.call.fn(mockViemWallet.signTransaction), '0xsomeSerialisedTransaction'],
      [matchers.call.fn(mockViemWallet.sendRawTransaction), mockTxHash],
      [matchers.call.fn(publicClient.celo.waitForTransactionReceipt), mockTxReceipt],
      [matchers.call.fn(publicClient.celo.getBlock), { timestamp: 1701102971 }],
    ]

    return defaultProviders
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it.each([
    {
      testSuffix: 'navigates to success screen when not initiated from modal',
      fromModal: false,
    },
    {
      testSuffix: 'navigates to success screen when initiated from modal',
      fromModal: true,
    },
  ])('sends a payment successfully with viem and $testSuffix', async ({ fromModal }) => {
    await expectSaga(sendPaymentSaga, { ...sendAction, fromModal })
      .withState(createMockStore({}).getState())
      .provide(createDefaultProviders())
      .call(getViemWallet, networkConfig.viemChain.celo, false)
      .put(
        addStandbyTransaction({
          context: { id: 'mock' },
          type: TokenTransactionTypeV2.Sent,
          networkId: NetworkId['celo-mainnet'],
          amount: {
            value: BigNumber(10).negated().toString(),
            tokenAddress: mockCusdAddress,
            tokenId: mockCusdTokenId,
          },
          address: mockQRCodeRecipient.address,
          metadata: {},
          feeCurrencyId: mockCeloTokenId,
          transactionHash: mockTxHash,
        })
      )
      .put(sendPaymentSuccess({ amount, tokenId: mockCusdTokenId, recipient: mockQRCodeRecipient }))
      .run()

    expect(navigate).toHaveBeenCalledWith(
      Screens.TransactionSuccessScreen,
      expect.objectContaining({ type: 'send' })
    )
    expect(AppAnalytics.track).toHaveBeenCalledTimes(3)
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_tx_start)
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      TransactionEvents.tx_confirmed,
      expect.objectContaining({ flow: 'send', status: 'success' })
    )
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_tx_complete, {
      txId: mockContext.id,
      recipientAddress: mockQRCodeRecipient.address,
      amount: '10',
      usdAmount: '10',
      tokenAddress: mockCusdAddress,
      tokenId: mockCusdTokenId,
      networkId: 'celo-mainnet',
      isTokenManuallyImported: false,
    })
  })

  it('sends a payment successfully for celo and logs a withdrawal event', async () => {
    await expectSaga(sendPaymentSaga, { ...sendAction, tokenId: mockCeloTokenId })
      .withState(createMockStore({}).getState())
      .provide([
        // The send-time check refuses to sign a send the live CELO balance
        // cannot cover, so the live read reports enough CELO.
        [
          matchers.call.fn(readLiveFeeCurrencyBalances),
          dynamic(({ args }: any) =>
            args[1].map((token: any) =>
              token.tokenId === mockCeloTokenId ? { ...token, balance: new BigNumber(100) } : token
            )
          ),
        ],
        ...createDefaultProviders(),
      ])
      .call(getViemWallet, networkConfig.viemChain.celo, false)
      .put(
        addStandbyTransaction({
          context: { id: 'mock' },
          type: TokenTransactionTypeV2.Sent,
          networkId: NetworkId['celo-mainnet'],
          amount: {
            value: BigNumber(10).negated().toString(),
            tokenAddress: mockCeloAddress,
            tokenId: mockCeloTokenId,
          },
          address: mockQRCodeRecipient.address,
          metadata: {},
          feeCurrencyId: mockCeloTokenId,
          transactionHash: mockTxHash,
        })
      )
      .put(sendPaymentSuccess({ amount, tokenId: mockCeloTokenId, recipient: mockQRCodeRecipient }))
      .run()

    expect(AppAnalytics.track).toHaveBeenCalledTimes(4)
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_tx_start)
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_tx_complete, {
      txId: mockContext.id,
      recipientAddress: mockQRCodeRecipient.address,
      amount: '10',
      usdAmount: '10',
      tokenAddress: mockCeloAddress,
      tokenId: mockCeloTokenId,
      networkId: 'celo-mainnet',
      isTokenManuallyImported: false,
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(CeloExchangeEvents.celo_withdraw_completed, {
      amount: '10',
    })
  })

  it('fails if user cancels PIN input', async () => {
    const account = '0x000123'
    await expectSaga(sendPaymentSaga, sendAction)
      .withState(createMockStore({}).getState())
      .provide([
        [call(getConnectedAccount), account],
        [matchers.call.fn(unlockAccount), UnlockResult.CANCELED],
      ])
      .put(sendPaymentFailure())
      .not.put.actionType(AlertActions.SHOW)
      .run()
    expect(AppAnalytics.track).toHaveBeenCalledTimes(1)
  })

  it('fails if sendRawTransaction throws', async () => {
    await expectSaga(sendPaymentSaga, sendAction)
      .withState(createMockStore({}).getState())
      .provide([
        [matchers.call.fn(mockViemWallet.sendRawTransaction), throwError(new Error('tx failed'))],
        ...createDefaultProviders(),
      ])
      .call(getViemWallet, networkConfig.viemChain.celo, false)
      .put(sendPaymentFailure())
      .not.put.actionType(AlertActions.SHOW)
      .not.put.actionType(addStandbyTransaction.type)
      .not.put.actionType(transactionConfirmed.type)
      .run()
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_tx_start)
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_tx_error, {
      error: 'tx failed',
    })
  })

  it('keeps a broadcast send pending when the receipt wait fails', async () => {
    await expectSaga(sendPaymentSaga, sendAction)
      .withState(createMockStore({}).getState())
      .provide([
        [
          matchers.call.fn(publicClient.celo.waitForTransactionReceipt),
          throwError(new Error('Timed out while waiting for transaction')),
        ],
        ...createDefaultProviders(),
      ])
      .put.like({
        action: {
          type: inFlightAdvance.type,
          payload: {
            toStatus: 'pending-confirmation',
            patch: { pollContext: { hash: mockTxHash, receiptWaitFailed: true } },
          },
        },
      })
      .put(sendPaymentFailure())
      .not.put.actionType(inFlightFail.type)
      .not.put.actionType(AlertActions.SHOW)
      .not.put.actionType(Actions.SEND_PAYMENT_SUCCESS)
      .run()
    expect(navigate).not.toHaveBeenCalled()
    expect(AppAnalytics.track).toHaveBeenCalledWith(SendEvents.send_tx_error, {
      error: 'receipt_wait_failed',
    })
  })

  it('fails a broadcast send as reverted when the receipt is reverted', async () => {
    await expectSaga(sendPaymentSaga, sendAction)
      .withState(createMockStore({}).getState())
      .provide([
        [
          matchers.call.fn(publicClient.celo.waitForTransactionReceipt),
          { ...mockTxReceipt, status: 'reverted' },
        ],
        ...createDefaultProviders(),
      ])
      .put(sendPaymentFailure())
      .put.like({
        action: { type: inFlightFail.type, payload: { errorClass: { kind: 'revert' } } },
      })
      .not.put.actionType(Actions.SEND_PAYMENT_SUCCESS)
      .run()
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe(settleBroadcastSendFlows, () => {
  const hash = '0xsettlehash'
  const successParams = {
    fromTokenId: 'celo-mainnet:native',
    toTokenId: 'celo-mainnet:native',
    fromAmount: '1',
    toAmount: '1',
    transactionHash: hash,
    networkId: NetworkId['celo-mainnet'],
    type: 'send',
  }

  function stateWith({
    receiptWaitFailed = true,
    standbyStatus,
    feedStatus,
    feedHash = hash,
    flowKind = 'send',
  }: {
    receiptWaitFailed?: boolean
    standbyStatus?: TransactionStatus
    feedStatus?: TransactionStatus
    feedHash?: string
    flowKind?: string
  }) {
    return createMockStore({
      transactionInFlight: {
        byFlow: {
          'send-1': {
            flowId: 'send-1',
            flowKind,
            steps: 1,
            currentStep: 0,
            status: 'pending-confirmation',
            preparedTransactions: [],
            networkId: NetworkId['celo-mainnet'],
            retryCount: 0,
            startedAt: 1,
            pollContext: { hash, receiptWaitFailed, successParams },
          },
        },
      },
      transactions: {
        standbyTransactions: standbyStatus
          ? [
              {
                context: { id: 'tx-1', tag: 'send/saga', description: 'Send payment' },
                networkId: NetworkId['celo-mainnet'],
                type: TokenTransactionTypeV2.Sent,
                transactionHash: hash,
                status: standbyStatus,
              } as any,
            ]
          : [],
        transactionsByNetworkId: feedStatus
          ? {
              [NetworkId['celo-mainnet']]: [
                {
                  networkId: NetworkId['celo-mainnet'],
                  type: TokenTransactionTypeV2.Sent,
                  transactionHash: feedHash,
                  status: feedStatus,
                } as any,
              ],
            }
          : {},
      },
    } as any).getState()
  }

  it('resolves the flow as succeeded when the standby tx confirms', async () => {
    await expectSaga(settleBroadcastSendFlows)
      .withState(stateWith({ standbyStatus: TransactionStatus.Complete }))
      .put.like({
        action: {
          type: inFlightAdvance.type,
          payload: {
            flowId: 'send-1',
            toStatus: 'succeeded',
            patch: { pollContext: { hash, receiptWaitFailed: false, successParams } },
          },
        },
      })
      .run()
  })

  it('resolves the flow as succeeded when the tx shows up complete in the feed', async () => {
    await expectSaga(settleBroadcastSendFlows)
      .withState(stateWith({ feedStatus: TransactionStatus.Complete }))
      .put.like({
        action: { type: inFlightAdvance.type, payload: { toStatus: 'succeeded' } },
      })
      .run()
  })

  it.each(['swap', 'gold', 'dollarsSpend'])(
    'settles a %s flow left pending after broadcast',
    async (flowKind) => {
      await expectSaga(settleBroadcastSendFlows)
        .withState(stateWith({ feedStatus: TransactionStatus.Complete, flowKind }))
        .put.like({
          action: { type: inFlightAdvance.type, payload: { toStatus: 'succeeded' } },
        })
        .run()
    }
  )

  it('matches the feed hash regardless of letter case', async () => {
    await expectSaga(settleBroadcastSendFlows)
      .withState(
        stateWith({ feedStatus: TransactionStatus.Complete, feedHash: hash.toUpperCase() })
      )
      .put.like({
        action: { type: inFlightAdvance.type, payload: { toStatus: 'succeeded' } },
      })
      .run()
  })

  it('fails the flow as reverted when the tx failed on chain', async () => {
    await expectSaga(settleBroadcastSendFlows)
      .withState(stateWith({ feedStatus: TransactionStatus.Failed }))
      .put.like({
        action: {
          type: inFlightAdvance.type,
          payload: {
            toStatus: 'failed',
            patch: { lastErrorClass: { kind: 'revert', retryable: false } },
          },
        },
      })
      .run()
  })

  it('keeps the flow pending while the tx is still pending', async () => {
    await expectSaga(settleBroadcastSendFlows)
      .withState(stateWith({ standbyStatus: TransactionStatus.Pending }))
      .not.put.actionType(inFlightAdvance.type)
      .run()
  })

  it('leaves flows alone whose receipt wait did not fail', async () => {
    await expectSaga(settleBroadcastSendFlows)
      .withState(stateWith({ receiptWaitFailed: false, standbyStatus: TransactionStatus.Complete }))
      .not.put.actionType(inFlightAdvance.type)
      .run()
  })
})
