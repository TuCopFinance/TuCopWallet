import { PayloadAction } from '@reduxjs/toolkit'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { throwError } from 'redux-saga-test-plan/providers'
import { buyGoldSaga, sellGoldSaga } from 'src/gold/saga'
import {
  buyGoldError,
  buyGoldPending,
  buyGoldSuccess,
  sellGoldError,
  sellGoldPending,
  sellGoldSuccess,
} from 'src/gold/slice'
import { GoldBuyInfo, GoldSellInfo } from 'src/gold/types'
import { navigate } from 'src/navigator/NavigationService'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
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

const quote = {
  fromTokenId: mockCeurTokenId,
  toTokenId: mockCeloTokenId,
  fromAmount: '1000000000000000000',
  toAmount: '1000',
  pricePerOz: '4000',
  estimatedGasFee: '1',
  estimatedGasFeeUsd: '0',
  allowanceTarget: '',
  preparedTransactions,
}

const buyAction: PayloadAction<GoldBuyInfo> = {
  type: 'gold/buyGoldStart',
  payload: { fromTokenId: mockCeurTokenId, fromAmount: '1', quote },
}

// The sold token is looked up by fromTokenId; any known token works here.
const sellAction: PayloadAction<GoldSellInfo> = {
  type: 'gold/sellGoldStart',
  payload: {
    toTokenId: mockCeloTokenId,
    xautAmount: '0.001',
    quote: { ...quote, fromTokenId: mockCeurTokenId, toTokenId: mockCeloTokenId },
  },
}

const providers = (receipt: any) => [
  [matchers.call.fn(sendPreparedTransactions), [swapHash]],
  [matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt), receipt],
]

const timeout = throwError(new Error('Timed out while waiting for transaction'))
const reverted = { status: 'reverted', transactionHash: swapHash, blockNumber: BigInt(1) }

beforeEach(() => {
  jest.clearAllMocks()
})

describe('buyGoldSaga receipt wait', () => {
  it('keeps the buy pending when the receipt wait fails after broadcast', async () => {
    await expectSaga(buyGoldSaga, buyAction)
      .withState(store.getState())
      .provide(providers(timeout) as any)
      .put(buyGoldPending({ txHash: swapHash }))
      .not.put.actionType(buyGoldError.type)
      .not.put.actionType(buyGoldSuccess.type)
      .run()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('fails the buy when the receipt says it reverted', async () => {
    await expectSaga(buyGoldSaga, buyAction)
      .withState(store.getState())
      .provide(providers(reverted) as any)
      .put.actionType(buyGoldError.type)
      .not.put.actionType(buyGoldPending.type)
      .run()
  })
})

describe('sellGoldSaga receipt wait', () => {
  it('keeps the sell pending when the receipt wait fails after broadcast', async () => {
    await expectSaga(sellGoldSaga, sellAction)
      .withState(store.getState())
      .provide(providers(timeout) as any)
      .put(sellGoldPending({ txHash: swapHash }))
      .not.put.actionType(sellGoldError.type)
      .not.put.actionType(sellGoldSuccess.type)
      .run()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('fails the sell when the receipt says it reverted', async () => {
    await expectSaga(sellGoldSaga, sellAction)
      .withState(store.getState())
      .provide(providers(reverted) as any)
      .put.actionType(sellGoldError.type)
      .not.put.actionType(sellGoldPending.type)
      .run()
  })
})
