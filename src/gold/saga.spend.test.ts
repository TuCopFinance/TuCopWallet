import { PayloadAction } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { GoldEvents, TransactionEvents } from 'src/analytics/Events'
import { SPEND_BALANCE_SHORT } from 'src/gold/consts'
import { buyGoldSaga } from 'src/gold/saga'
import { buyGoldError, buyGoldPending } from 'src/gold/slice'
import { GoldBuyInfo } from 'src/gold/types'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import { extractRevertReason } from 'src/viem/extractRevertSelector'
import { SpendBalanceShortError } from 'src/viem/feeCurrencyAtSend'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'
import { createMockStore } from 'test/utils'
import {
  mockAccount,
  mockCeloTokenId,
  mockCeurAddress,
  mockCeurTokenId,
  mockTokenBalances,
} from 'test/values'
import { Address } from 'viem'

jest.mock('src/swap/referencePrices', () => ({
  swapReferencePricesSelector: () => ({ goldPriceUsd: null, goldPriceFetchedAt: null }),
}))
jest.mock('src/statsig')
jest.mock('src/analytics/AppAnalytics')

const swapHash = '0x3333333333333333333333333333333333333333333333333333333333333333'

const store = createMockStore({
  tokens: {
    tokenBalances: {
      [mockCeurTokenId]: { ...mockTokenBalances[mockCeurTokenId], priceUsd: '1', balance: '10' },
      [mockCeloTokenId]: { ...mockTokenBalances[mockCeloTokenId], priceUsd: '0.5', balance: '10' },
    },
  },
})

const preparedTransactions = getSerializablePreparedTransactions([
  {
    from: mockAccount,
    to: mockCeurAddress as Address,
    value: BigInt(0),
    data: '0x0',
    gas: BigInt(300_000),
    maxFeePerGas: BigInt(12_000_000_000),
    _baseFeePerGas: BigInt(6_000_000_000),
  },
])

const buyAction: PayloadAction<GoldBuyInfo> = {
  type: 'gold/buyGoldStart',
  payload: {
    fromTokenId: mockCeurTokenId,
    fromAmount: '2.5',
    quote: {
      fromTokenId: mockCeurTokenId,
      toTokenId: mockCeloTokenId,
      fromAmount: '2500000000000000000',
      toAmount: '1000',
      pricePerOz: '4000',
      estimatedGasFee: '1',
      estimatedGasFeeUsd: '0',
      allowanceTarget: '',
      preparedTransactions,
    },
  },
}

const success = { status: 'success', transactionHash: swapHash, blockNumber: BigInt(1), logs: [] }
const reverted = { status: 'reverted', transactionHash: swapHash, blockNumber: BigInt(1) }

function trackedProps(event: string) {
  return jest
    .mocked(AppAnalytics.track)
    .mock.calls.filter(([name]) => name === event)
    .map(([, props]) => props)
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('buyGoldSaga retry after a send error', () => {
  it("quotes again under the review's rule and with the loss the person accepted", async () => {
    const rawTx = {
      from: mockAccount,
      to: mockCeurAddress as Address,
      value: BigInt(0),
      data: '0x0' as const,
      gas: BigInt(300_000),
      maxFeePerGas: BigInt(12_000_000_000),
      _baseFeePerGas: BigInt(6_000_000_000),
    }
    let sends = 0
    let refetchArgs: any
    const accepted: PayloadAction<GoldBuyInfo> = {
      ...buyAction,
      payload: {
        ...buyAction.payload,
        quote: { ...buyAction.payload.quote, acceptedLossBps: 700 },
      },
    }
    await expectSaga(buyGoldSaga, accepted)
      .withState(store.getState())
      .provide([
        [
          matchers.call.fn(sendPreparedTransactions),
          dynamic(() => {
            sends += 1
            if (sends === 1) throw new Error('Missing or invalid parameters')
            return [swapHash]
          }),
        ],
        [
          matchers.call.fn(fetchSwapQuoteForExecution),
          dynamic(({ args }: { args: any[] }) => {
            refetchArgs = args[0]
            return { preparedTransactions: { type: 'possible', transactions: [rawTx] } }
          }),
        ],
        [matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt), success],
      ] as any)
      .run()
    expect(sends).toBe(2)
    expect(refetchArgs).toEqual(
      expect.objectContaining({
        shownCostDecides: true,
        acceptedLossBps: 700,
        feature: 'gold',
        // The reviewed quote asked these (useGoldQuote).
        slippagePercentage: '1',
        atomicBatch: true,
      })
    )
  })
})

describe('buyGoldSaga spend check', () => {
  it('passes the spent amount to the send-time fee check', async () => {
    let options: any
    await expectSaga(buyGoldSaga, buyAction)
      .withState(store.getState())
      .provide([
        [
          matchers.call.fn(sendPreparedTransactions),
          dynamic(({ args }: { args: any[] }) => {
            options = args[5]
            return [swapHash]
          }),
        ],
        [matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt), success],
      ] as any)
      .run()
    expect(options.spend.tokenId).toBe(mockCeurTokenId)
    expect(options.spend.amount).toEqual(new BigNumber('2.5'))
    expect(options.feature).toBe('gold')
  })

  it('shows the lower-amount state when the spent token cannot cover amount + fee', async () => {
    await expectSaga(buyGoldSaga, buyAction)
      .withState(store.getState())
      .provide([
        [matchers.call.fn(sendPreparedTransactions), throwError(new SpendBalanceShortError())],
      ] as any)
      .put(buyGoldError(SPEND_BALANCE_SHORT))
      .run()
    expect(trackedProps(GoldEvents.gold_buy_submit_error)).toEqual([
      expect.objectContaining({
        error: 'SpendBalanceShortError',
        errorCode: SPEND_BALANCE_SHORT,
        txCount: 1,
      }),
    ])
  })

  it('names the revert in gold_buy_submit_error', async () => {
    await expectSaga(buyGoldSaga, buyAction)
      .withState(store.getState())
      .provide([
        [matchers.call.fn(sendPreparedTransactions), [swapHash]],
        [matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt), reverted],
        [matchers.call.fn(extractRevertReason), { selector: '0xd81b2f2e' }],
      ] as any)
      .run()
    expect(trackedProps(GoldEvents.gold_buy_submit_error)).toEqual([
      expect.objectContaining({
        errorCode: 'reverted_onchain',
        revertSelector: '0xd81b2f2e',
        revertName: 'AllowanceExpired',
      }),
    ])
    expect(trackedProps(TransactionEvents.tx_confirmed)).toEqual([
      expect.objectContaining({ flow: 'gold_buy', status: 'reverted' }),
    ])
  })

  it('tracks tx_pending when the receipt wait fails', async () => {
    await expectSaga(buyGoldSaga, buyAction)
      .withState(store.getState())
      .provide([
        [matchers.call.fn(sendPreparedTransactions), [swapHash]],
        [
          matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt),
          throwError(new Error('Timed out while waiting for transaction')),
        ],
      ] as any)
      .put(buyGoldPending({ txHash: swapHash }))
      .run()
    expect(trackedProps(TransactionEvents.tx_pending)).toEqual([
      expect.objectContaining({ flow: 'gold_buy', waitedMs: expect.any(Number) }),
    ])
    expect(trackedProps(TransactionEvents.tx_confirmed)).toEqual([])
  })
})
