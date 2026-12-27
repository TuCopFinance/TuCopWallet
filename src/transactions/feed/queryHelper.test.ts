import BigNumber from 'bignumber.js'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { SwapEvents } from 'src/analytics/Events'
import { vibrateSuccess } from 'src/styles/hapticFeedback'
import * as TokenSelectors from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { FetchMock } from 'jest-fetch-mock/types'
import { classifyHttpError } from 'src/sentry/classifyHttpError'
import {
  QueryResponse,
  deduplicateTransactions,
  handlePollResponse,
  isTransactionEligible,
  queryChainTransactionsFeed,
} from 'src/transactions/feed/queryHelper'
import { updateTransactions } from 'src/transactions/slice'
import {
  NetworkId,
  TokenExchange,
  TokenTransaction,
  TokenTransactionTypeV2,
  TokenTransfer,
  TransactionStatus,
} from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import {
  mockAddress,
  mockApprovalTransaction,
  mockCeloTokenId,
  mockEarnClaimRewardTransaction,
  mockEarnDepositTransaction,
  mockEarnSwapDeposit,
  mockEarnWithdrawTransaction,
} from 'test/values'

jest.mock('src/styles/hapticFeedback')

const mockSentTransaction: TokenTransfer = {
  type: TokenTransactionTypeV2.Sent,
  amount: {
    value: '1',
    tokenId: networkConfig.copmTokenId,
  },
  transactionHash: '0x123',
  timestamp: Date.now(),
  block: '1234',
  networkId: NetworkId['celo-mainnet'],
  address: mockAddress,
  status: TransactionStatus.Complete,
  metadata: {},
  fees: [],
}

const mockReceivedTransaction: TokenTransfer = {
  ...mockSentTransaction,
  type: TokenTransactionTypeV2.Received,
  amount: {
    value: '1',
    tokenId: networkConfig.copmTokenId,
  },
}

const mockSwapTransaction: TokenExchange = {
  type: TokenTransactionTypeV2.SwapTransaction,
  inAmount: {
    value: '1',
    tokenId: networkConfig.copmTokenId,
  },
  outAmount: {
    value: '1',
    tokenId: networkConfig.usdtTokenId,
  },
  transactionHash: '0x123',
  timestamp: Date.now(),
  block: '1234',
  networkId: NetworkId['celo-mainnet'],
  status: TransactionStatus.Complete,
  fees: [],
}

describe('deduplicateTransactions', () => {
  const withValue = {
    transactionHash: '0xsame',
    type: TokenTransactionTypeV2.Received,
    amount: {
      value: '2.5',
      tokenId: 'celo-mainnet:usdt',
      localAmount: { value: '9508.26', currencyCode: 'COP', exchangeRate: '3803.3' },
    },
  } as unknown as TokenTransaction
  const withoutValue = {
    transactionHash: '0xsame',
    type: TokenTransactionTypeV2.Received,
    amount: { value: '2.5', tokenId: 'celo-mainnet:usdt' },
  } as unknown as TokenTransaction

  it('keeps the record with the stored value when the backfill copy comes later', () => {
    expect(deduplicateTransactions([withValue], [withoutValue])).toEqual([withValue])
  })

  it('keeps the record with the stored value when it comes later', () => {
    expect(deduplicateTransactions([withoutValue], [withValue])).toEqual([withValue])
  })

  it('takes the final status from the backfill copy when the stored record is pending', () => {
    const pending = { ...withValue, status: TransactionStatus.Pending } as TokenTransaction
    const confirmed = { ...withoutValue, status: TransactionStatus.Complete } as TokenTransaction
    const expected = { ...withValue, status: TransactionStatus.Complete }
    expect(deduplicateTransactions([pending], [confirmed])).toEqual([expected])
    expect(deduplicateTransactions([confirmed], [pending])).toEqual([expected])
  })

  it('never goes back from a final status to pending', () => {
    const failed = { ...withValue, status: TransactionStatus.Failed } as TokenTransaction
    const pending = { ...withValue, status: TransactionStatus.Pending } as TokenTransaction
    expect(deduplicateTransactions([failed], [pending])).toEqual([failed])
    expect(deduplicateTransactions([pending], [failed])).toEqual([failed])
  })

  it('keeps the last record when neither has a stored value', () => {
    const later = { ...withoutValue, timestamp: 2 } as TokenTransaction
    expect(deduplicateTransactions([withoutValue], [later])).toEqual([later])
  })
})

describe('handlePollResponse', () => {
  const dispatchSpy = jest.fn()

  const mockCompletedTransaction = {
    transactionHash: '0x123',
    status: TransactionStatus.Complete,
  } as TokenTransaction

  const mockPendingTransaction = {
    transactionHash: '0xabc',
    status: TransactionStatus.Pending,
  } as TokenTransaction

  const mockPendingCrossChainTransaction = {
    type: TokenTransactionTypeV2.CrossChainSwapTransaction,
    transactionHash: '0xabc',
    status: TransactionStatus.Pending,
  } as TokenTransaction

  const mockCompletedCrossChainTransaction = {
    type: TokenTransactionTypeV2.CrossChainSwapTransaction,
    transactionHash: '0xabc',
    status: TransactionStatus.Complete,
    inAmount: {
      value: '0.1',
      tokenId: 'op-mainnet:native',
    },
    outAmount: {
      value: '0.2',
      tokenId: 'base-mainnet:native',
    },
    fees: [
      {
        type: 'SECURITY_FEE',
        amount: {
          value: '0.3',
          tokenId: 'base-mainnet:native',
        },
      },
      {
        type: 'APP_FEE',
        amount: {
          value: '0.4',
          tokenId: 'base-mainnet:native',
        },
      },
      {
        type: 'CROSS_CHAIN_FEE',
        amount: {
          value: '0.5',
          tokenId: 'base-mainnet:native',
        },
      },
    ],
  } as TokenTransaction

  const mockQueryResponse = (mockTransactions: TokenTransaction[]): QueryResponse => ({
    data: {
      tokenTransactionsV3: {
        transactions: mockTransactions,
        pageInfo: {
          startCursor: null,
          endCursor: null,
          hasNextPage: false,
          hasPreviousPage: false,
        },
      },
    },
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should update cached transactions and vibrate when there are new completed transactions', () => {
    const mockTransactions = [mockCompletedTransaction]
    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {},
      pendingTxHashesByNetwork: {},
      pendingStandbyTxHashesByNetwork: {},
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse(mockTransactions))

    expect(vibrateSuccess).toHaveBeenCalledTimes(1)
    expect(dispatchSpy).toHaveBeenCalledTimes(1)
    expect(dispatchSpy).toHaveBeenCalledWith(
      updateTransactions({ networkId: NetworkId['celo-mainnet'], transactions: mockTransactions })
    )
  })

  it('should update cached transactions and vibrate when the cached transaction was in the pending status', () => {
    const mockTransactions = [mockCompletedTransaction]

    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {},
      pendingTxHashesByNetwork: {
        [NetworkId['celo-mainnet']]: new Set([mockCompletedTransaction.transactionHash]),
      },
      pendingStandbyTxHashesByNetwork: {},
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse(mockTransactions))

    expect(vibrateSuccess).toHaveBeenCalledTimes(1)
    expect(dispatchSpy).toHaveBeenCalledTimes(1)
    expect(dispatchSpy).toHaveBeenCalledWith(
      updateTransactions({ networkId: NetworkId['celo-mainnet'], transactions: mockTransactions })
    )
  })

  it('stores the backend record again when the stored copy has no value', () => {
    const backendRecord = {
      ...mockCompletedTransaction,
      amount: {
        value: '1',
        tokenId: 'celo-mainnet:usdt',
        localAmount: { value: '3800', currencyCode: 'COP', exchangeRate: '3800' },
      },
    } as unknown as TokenTransaction

    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {
        [NetworkId['celo-mainnet']]: new Set([mockCompletedTransaction.transactionHash]),
      },
      pendingTxHashesByNetwork: {},
      pendingStandbyTxHashesByNetwork: {},
      getStoredTransactions: () => [
        { ...mockCompletedTransaction, networkId: NetworkId['celo-mainnet'] } as TokenTransaction,
      ],
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse([backendRecord]))

    expect(vibrateSuccess).not.toHaveBeenCalled()
    expect(dispatchSpy).toHaveBeenCalledWith(
      updateTransactions({ networkId: NetworkId['celo-mainnet'], transactions: [backendRecord] })
    )
  })

  it('keeps the stored rows the page does not bring when it stores the page', () => {
    const olderRow = {
      transactionHash: '0xolder',
      networkId: NetworkId['celo-mainnet'],
      status: TransactionStatus.Complete,
    } as TokenTransaction
    const otherNetworkRow = {
      transactionHash: '0xother',
      networkId: NetworkId['ethereum-mainnet'],
      status: TransactionStatus.Complete,
    } as TokenTransaction
    const newRow = {
      ...mockCompletedTransaction,
      networkId: NetworkId['celo-mainnet'],
    } as TokenTransaction

    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {},
      pendingTxHashesByNetwork: {},
      pendingStandbyTxHashesByNetwork: {},
      getStoredTransactions: () => [olderRow, otherNetworkRow],
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse([newRow]))

    expect(dispatchSpy).toHaveBeenCalledWith(
      updateTransactions({ networkId: NetworkId['celo-mainnet'], transactions: [olderRow, newRow] })
    )
  })

  it('merges into the stored rows as they are when the answer arrives', () => {
    const backfillRow = {
      transactionHash: '0xbackfill',
      networkId: NetworkId['celo-mainnet'],
      status: TransactionStatus.Complete,
    } as TokenTransaction
    const newRow = { ...mockCompletedTransaction, networkId: NetworkId['celo-mainnet'] }
    let stored: TokenTransaction[] = []
    const onResponse = handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {},
      pendingTxHashesByNetwork: {},
      pendingStandbyTxHashesByNetwork: {},
      getStoredTransactions: () => stored,
      dispatch: dispatchSpy,
    })
    // The backfill saves its rows after the request started, before the answer.
    stored = [backfillRow]
    onResponse(NetworkId['celo-mainnet'], mockQueryResponse([newRow as TokenTransaction]))

    expect(dispatchSpy).toHaveBeenCalledWith(
      updateTransactions({
        networkId: NetworkId['celo-mainnet'],
        transactions: [backfillRow, newRow],
      })
    )
  })

  it('stores a movement that was pending and came back failed', () => {
    const failed = {
      ...mockPendingTransaction,
      status: TransactionStatus.Failed,
    } as TokenTransaction
    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {},
      pendingTxHashesByNetwork: {
        [NetworkId['celo-mainnet']]: new Set([mockPendingTransaction.transactionHash]),
      },
      pendingStandbyTxHashesByNetwork: {},
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse([failed]))

    expect(vibrateSuccess).not.toHaveBeenCalled()
    expect(dispatchSpy).toHaveBeenCalledWith(
      updateTransactions({ networkId: NetworkId['celo-mainnet'], transactions: [failed] })
    )
  })

  it('should not update cached transactions when there are no new completed transactions', () => {
    const mockTransactions = [mockCompletedTransaction]

    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {
        [NetworkId['celo-mainnet']]: new Set([mockCompletedTransaction.transactionHash]),
      },
      pendingTxHashesByNetwork: {},
      pendingStandbyTxHashesByNetwork: {},
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse(mockTransactions))

    expect(dispatchSpy).not.toHaveBeenCalled()
    expect(vibrateSuccess).not.toHaveBeenCalled()
  })

  it('should update cached transactions without vibration when there are new pending transactions', () => {
    const mockTransactions = [mockPendingTransaction]
    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {},
      pendingTxHashesByNetwork: {},
      pendingStandbyTxHashesByNetwork: {},
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse(mockTransactions))

    expect(vibrateSuccess).not.toHaveBeenCalled()
    expect(dispatchSpy).toHaveBeenCalledTimes(1)
    expect(dispatchSpy).toHaveBeenCalledWith(
      updateTransactions({ networkId: NetworkId['celo-mainnet'], transactions: mockTransactions })
    )
  })

  it('should not update cached transactions when there are no new pending transactions', () => {
    const mockTransactions = [mockPendingTransaction]

    handlePollResponse({
      pageInfo: {},
      setFetchedResult: jest.fn(),
      completedTxHashesByNetwork: {},
      pendingTxHashesByNetwork: {
        [NetworkId['celo-mainnet']]: new Set([mockPendingTransaction.transactionHash]),
      },
      pendingStandbyTxHashesByNetwork: {},
      dispatch: dispatchSpy,
    })(NetworkId['celo-mainnet'], mockQueryResponse(mockTransactions))

    expect(dispatchSpy).not.toHaveBeenCalled()
    expect(vibrateSuccess).not.toHaveBeenCalled()
  })

  it.each([
    { caseName: 'pending', propName: 'pendingTxHashesByNetwork' },
    { caseName: 'standby', propName: 'pendingStandbyTxHashesByNetwork' },
  ])(
    'should send analytics event when cross-chain $caseName transaction status changed to `Complete`',
    ({ propName }) => {
      jest.spyOn(TokenSelectors, 'tokensByIdSelector').mockReturnValue({
        'op-mainnet:native': { priceUsd: new BigNumber(100) } as TokenBalance,
        'base-mainnet:native': { priceUsd: new BigNumber(1000) } as TokenBalance,
      })

      handlePollResponse({
        pageInfo: {},
        setFetchedResult: jest.fn(),
        completedTxHashesByNetwork: {},
        pendingTxHashesByNetwork: {},
        pendingStandbyTxHashesByNetwork: {},
        [propName]: {
          [NetworkId['celo-mainnet']]: new Set([mockPendingCrossChainTransaction.transactionHash]),
        },
        dispatch: dispatchSpy,
      })(NetworkId['celo-mainnet'], mockQueryResponse([mockCompletedCrossChainTransaction]))

      expect(AppAnalytics.track).toHaveBeenCalledWith(SwapEvents.swap_execute_success, {
        swapType: 'cross-chain',
        swapExecuteTxId: '0xabc',
        toTokenId: 'op-mainnet:native',
        toTokenAmount: '0.1',
        toTokenAmountUsd: 10,
        fromTokenId: 'base-mainnet:native',
        fromTokenAmount: '0.2',
        fromTokenAmountUsd: 200,
        networkFeeTokenId: 'base-mainnet:native',
        networkFeeAmount: '0.3',
        networkFeeAmountUsd: 300,
        appFeeTokenId: 'base-mainnet:native',
        appFeeAmount: '0.4',
        appFeeAmountUsd: 400,
        crossChainFeeTokenId: 'base-mainnet:native',
        crossChainFeeAmount: '0.5',
        crossChainFeeAmountUsd: 500,
      })
    }
  )
})

describe('queryChainTransactionsFeed', () => {
  const mockFetch = fetch as FetchMock

  beforeEach(() => {
    mockFetch.resetMocks()
  })

  it('throws an http_5xx classified error on a 502 HTML page instead of a JSON parse error', async () => {
    mockFetch.mockResponseOnce('<html><body>502 Bad Gateway</body></html>', {
      status: 502,
      statusText: 'Bad Gateway',
      headers: { 'Content-Type': 'text/html' },
    })

    const error = await queryChainTransactionsFeed({
      address: mockAddress,
      localCurrencyCode: 'COP',
      networkId: NetworkId['celo-mainnet'],
    }).catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('blockchain-api graphql 502 Bad Gateway')
    expect(classifyHttpError(error)).toBe('http_5xx')
  })

  it('throws an http_4xx classified error on a 404', async () => {
    mockFetch.mockResponseOnce('not found', { status: 404, statusText: 'Not Found' })

    const error = await queryChainTransactionsFeed({
      address: mockAddress,
      localCurrencyCode: 'COP',
      networkId: NetworkId['celo-mainnet'],
    }).catch((e) => e)

    expect(classifyHttpError(error)).toBe('http_4xx')
  })

  it('parses a successful response and tags transactions with the network', async () => {
    mockFetch.mockResponseOnce(
      JSON.stringify({
        data: {
          tokenTransactionsV3: {
            pageInfo: {
              startCursor: '1',
              endCursor: '1',
              hasNextPage: false,
              hasPreviousPage: false,
            },
            transactions: [],
          },
        },
      })
    )

    const result = await queryChainTransactionsFeed({
      address: mockAddress,
      localCurrencyCode: 'COP',
      networkId: NetworkId['celo-mainnet'],
    })

    expect(result.data.tokenTransactionsV3.transactions).toEqual([])
  })
})

describe('isTransactionEligible', () => {
  it.each([
    { ...mockApprovalTransaction, tokenId: networkConfig.copmTokenId },
    mockSentTransaction,
    mockReceivedTransaction,
    mockSwapTransaction,
  ])('should return true if tokens involved is an allowed token ($type)', (transaction) => {
    expect(isTransactionEligible(transaction)).toEqual(true)
  })

  it.each([
    mockApprovalTransaction,
    { ...mockSentTransaction, amount: { value: 1, tokenId: mockCeloTokenId } },
    { ...mockReceivedTransaction, amount: { value: 1, tokenId: mockCeloTokenId } },
    { ...mockSwapTransaction, inAmount: { value: 1, tokenId: mockCeloTokenId } },
    { ...mockSwapTransaction, outAmount: { value: 1, tokenId: mockCeloTokenId } },
  ])('should return false if tokens involved is not an allowed token ($type)', (transaction) => {
    expect(isTransactionEligible(transaction)).toEqual(false)
  })

  it.each([
    mockEarnClaimRewardTransaction,
    mockEarnSwapDeposit,
    mockEarnDepositTransaction,
    mockEarnWithdrawTransaction,
    { type: TokenTransactionTypeV2.CrossChainSwapTransaction } as TokenTransaction,
    { type: TokenTransactionTypeV2.NftReceived } as TokenTransaction,
    { type: TokenTransactionTypeV2.NftSent } as TokenTransaction,
  ])('should return false for transaction type: $type', (transaction) => {
    expect(isTransactionEligible(transaction)).toEqual(false)
  })
})
