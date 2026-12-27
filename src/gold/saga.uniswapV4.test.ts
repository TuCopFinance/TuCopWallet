import { PayloadAction } from '@reduxjs/toolkit'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import { buyGoldSaga } from 'src/gold/saga'
import { buyGoldSuccess } from 'src/gold/slice'
import { GoldBuyInfo } from 'src/gold/types'
import { SwapQuoteGuardError } from 'src/swap/quoteGuards'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { signAndBuildUniswapV4SwapTx } from 'src/swap/uniswapV4Saga'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import { withLiveSpendBalances } from 'src/viem/feeCurrencyAtSend'
import { prepareTransactions } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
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

const approveHash = '0x1111111111111111111111111111111111111111111111111111111111111111'
const swapHash = '0x3333333333333333333333333333333333333333333333333333333333333333'
const UNIVERSAL_ROUTER = '0x8b844f885672f333bc0042cb669255f93a4c1e6b'

const store = createMockStore({
  tokens: {
    tokenBalances: {
      [mockCeurTokenId]: { ...mockTokenBalances[mockCeurTokenId], priceUsd: '1', balance: '10' },
      [mockCeloTokenId]: { ...mockTokenBalances[mockCeloTokenId], priceUsd: '0.5', balance: '10' },
    },
  },
})

const txFields = {
  from: mockAccount as Address,
  value: BigInt(0),
  gas: BigInt(300_000),
  maxFeePerGas: BigInt(12_000_000_000),
  _baseFeePerGas: BigInt(6_000_000_000),
}
const approveTxs = getSerializablePreparedTransactions([
  { ...txFields, to: mockCeurAddress as Address, data: '0x095ea7b3' },
])
const swapTx = {
  from: mockAccount as Address,
  to: UNIVERSAL_ROUTER as Address,
  data: '0x3593564c' as const,
  value: BigInt(0),
}
const preparedSwap = [{ ...txFields, ...swapTx }]
const permit2 = {
  buildTxUrl: '/api/swap/build-tx',
  typedData: {},
  buildTxRequest: {},
} as unknown as UniswapV4Permit2Metadata

function buyAction(preparedTransactions: typeof approveTxs): PayloadAction<GoldBuyInfo> {
  return {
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
        allowanceTarget: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
        preparedTransactions,
        swapProvider: 'uniswap-v4',
        permit2,
      },
    },
  }
}

const success = { status: 'success', transactionHash: swapHash, blockNumber: BigInt(1), logs: [] }

function providers(sends: any[][]) {
  return [
    [
      matchers.call.fn(sendPreparedTransactions),
      dynamic(({ args }: { args: any[] }) => {
        sends.push(args)
        return sends.length === 1 && args[0].length && args[0][0].to !== UNIVERSAL_ROUTER
          ? [approveHash]
          : [swapHash]
      }),
    ],
    [matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt), success],
    [matchers.call.fn(signAndBuildUniswapV4SwapTx), swapTx],
    [
      matchers.call.fn(withLiveSpendBalances),
      { feeCurrencies: [], spendToken: store.getState().tokens.tokenBalances[mockCeurTokenId] },
    ],
    [matchers.call.fn(prepareTransactions), { type: 'possible', transactions: preparedSwap }],
  ] as any
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('buyGoldSaga on a uniswap-v4 Permit2 quote', () => {
  it('sends the approve, then the swap built after the Permit2 signature', async () => {
    const sends: any[][] = []
    await expectSaga(buyGoldSaga, buyAction(approveTxs))
      .withState(store.getState())
      .provide(providers(sends))
      .call.fn(signAndBuildUniswapV4SwapTx)
      .put(buyGoldSuccess({ txHash: swapHash }))
      .run()

    expect(sends).toHaveLength(2)
    expect(sends[0][0]).toEqual(approveTxs)
    expect(sends[1][0]).toEqual(getSerializablePreparedTransactions(preparedSwap as any))
    expect(sends[1][5]).toEqual(
      expect.objectContaining({ feature: 'gold', provider: 'uniswap-v4' })
    )
  })

  it('skips the approve send when the allowance already covers the sell', async () => {
    const sends: any[][] = []
    await expectSaga(buyGoldSaga, buyAction([]))
      .withState(store.getState())
      .provide(providers(sends))
      .put(buyGoldSuccess({ txHash: swapHash }))
      .run()

    expect(sends).toHaveLength(1)
    expect(sends[0][0][0].to).toBe(UNIVERSAL_ROUTER)
  })

  it('does not send the swap when the approve reverts', async () => {
    const sends: any[][] = []
    await expectSaga(buyGoldSaga, buyAction(approveTxs))
      .withState(store.getState())
      .provide([
        [
          matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt),
          { ...success, status: 'reverted', transactionHash: approveHash },
        ],
        ...providers(sends),
      ])
      .not.call.fn(signAndBuildUniswapV4SwapTx)
      .not.put(buyGoldSuccess({ txHash: swapHash }))
      .run()

    expect(sends).toHaveLength(1)
  })

  it('sends no swap when the built tx fails the guard', async () => {
    const sends: any[][] = []
    await expectSaga(buyGoldSaga, buyAction(approveTxs))
      .withState(store.getState())
      .provide([
        [
          matchers.call.fn(signAndBuildUniswapV4SwapTx),
          throwError(new SwapQuoteGuardError('target_not_allowed', 'uniswap-v4')),
        ],
        ...providers(sends),
      ])
      .not.call.fn(prepareTransactions)
      .not.put(buyGoldSuccess({ txHash: swapHash }))
      .run()

    expect(sends).toHaveLength(1)
    expect(sends[0][0]).toEqual(approveTxs)
  })
})
