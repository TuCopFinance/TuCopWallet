import { PayloadAction } from '@reduxjs/toolkit'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import { BATCH_EXECUTOR_ABI } from 'src/dollarsSpend/batchExecutorAbi'
import { navigate } from 'src/navigator/NavigationService'
import { swapError, swapPending, swapStart, swapSuccess } from 'src/swap/slice'
import { Field, SwapInfo, UNISWAP_V4_PROVIDER } from 'src/swap/types'
import { uniswapV4SwapSubmitSaga } from 'src/swap/uniswapV4Saga'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import { readLiveFeeCurrencyBalances } from 'src/viem/feeCurrencyAtSend'
import { prepareTransactions } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
import { getViemWallet } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'
import {
  mockAccount,
  mockCeloTokenId,
  mockCeurAddress,
  mockCeurTokenId,
  mockTokenBalances,
} from 'test/values'
import { Address, decodeFunctionData } from 'viem'

jest.mock('src/statsig')
jest.mock('src/viem/prepareTransactions', () => ({
  ...jest.requireActual('src/viem/prepareTransactions'),
  prepareTransactions: jest.fn(),
}))

const swapHash = '0x2222222222222222222222222222222222222222222222222222222222222222'

const store = createMockStore({
  tokens: {
    tokenBalances: {
      [mockCeurTokenId]: { ...mockTokenBalances[mockCeurTokenId], priceUsd: '1', balance: '10' },
      [mockCeloTokenId]: { ...mockTokenBalances[mockCeloTokenId], priceUsd: '0.5', balance: '10' },
    },
  },
})

const action: PayloadAction<SwapInfo> = {
  type: swapStart.type,
  payload: {
    swapId: 'v4-swap-id',
    userInput: {
      updatedField: Field.FROM,
      fromTokenId: mockCeurTokenId,
      toTokenId: mockCeloTokenId,
      swapAmount: { [Field.FROM]: '1', [Field.TO]: '2' },
    },
    quote: {
      // Already approved: no approve phase, only the batch follower.
      preparedTransactions: [],
      receivedAt: 1,
      price: '2',
      appFeePercentageIncludedInPrice: '0',
      provider: UNISWAP_V4_PROVIDER,
      estimatedPriceImpact: null,
      allowanceTarget: '0x000000000022d473030f116ddee9f6b43ac78ba3',
      swapType: 'same-chain',
      batchCalls: [
        { to: '0x000000000022d473030f116ddee9f6b43ac78ba3', data: '0x87517c45', value: '0' },
        { to: '0x8b844f885672f333bc0042cb669255f93a4c1e6b', data: '0x3593564c', value: '0' },
      ],
    },
    areSwapTokensShuffled: false,
  },
}

const providers = (receipt: any) => [
  [
    matchers.call(getViemWallet, networkConfig.viemChain[Network.Celo]),
    { account: { address: mockAccount } },
  ],
  [matchers.call.fn(readLiveFeeCurrencyBalances), []],
  [matchers.call.fn(sendPreparedTransactions), [swapHash]],
  [matchers.call.fn(publicClient[Network.Celo].waitForTransactionReceipt), receipt],
  [
    matchers.call.fn(publicClient[Network.Celo].getCode),
    `0xef0100${networkConfig.batchExecutorAddressCelo.slice(2).toLowerCase()}`,
  ],
]

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(prepareTransactions).mockResolvedValue({
    type: 'possible',
    transactions: [
      {
        from: mockAccount,
        to: mockCeurAddress as Address,
        value: BigInt(0),
        data: '0x0',
        gas: BigInt(300_000),
        maxFeePerGas: BigInt(12_000_000_000),
        _baseFeePerGas: BigInt(6_000_000_000),
      },
    ],
    feeCurrency: mockTokenBalances[mockCeloTokenId] as any,
  } as any)
})

describe('uniswapV4SwapSubmitSaga with batch calls', () => {
  it('sends only the batch when the quote also has prepared approve and swap', async () => {
    const prepared = getSerializablePreparedTransactions([
      {
        from: mockAccount,
        to: mockCeurAddress as Address,
        data: '0x095ea7b3',
        value: BigInt(0),
        gas: BigInt(60_000),
        maxFeePerGas: BigInt(12_000_000_000),
        _baseFeePerGas: BigInt(6_000_000_000),
      },
      {
        from: mockAccount,
        to: '0x4861840C2EfB2b98312B0aE34d86fD73E8f9B6f6',
        data: '0x6cc6bc16',
        value: BigInt(0),
        gas: BigInt(300_000),
        maxFeePerGas: BigInt(12_000_000_000),
        _baseFeePerGas: BigInt(6_000_000_000),
      },
    ])
    const batchCalls = [
      { to: mockCeurAddress, data: '0xa9059cbbfee0', value: '0' },
      { to: mockCeurAddress, data: '0x095ea7b3cafe', value: '0' },
      { to: '0x4861840C2EfB2b98312B0aE34d86fD73E8f9B6f6', data: '0x6cc6bc16beef', value: '0' },
    ]
    const mentoAction = {
      ...action,
      payload: {
        ...action.payload,
        quote: {
          ...action.payload.quote,
          provider: 'mento',
          preparedTransactions: prepared,
          batchCalls,
        },
      },
    } as PayloadAction<SwapInfo>
    let sends = 0
    await expectSaga(uniswapV4SwapSubmitSaga, mentoAction)
      .withState(store.getState())
      .provide([
        [
          matchers.call.fn(sendPreparedTransactions),
          dynamic(() => {
            sends += 1
            return [swapHash]
          }),
        ],
        ...providers({ status: 'success', transactionHash: swapHash, blockNumber: BigInt(1) }),
      ] as any)
      .put.actionType(swapSuccess.type)
      .run()

    expect(sends).toBe(1)
    const { baseTransactions } = jest.mocked(prepareTransactions).mock.calls[0][0]
    expect(baseTransactions).toHaveLength(1)
    expect(baseTransactions[0].to).toBe(mockAccount)
    const { args } = decodeFunctionData({
      abi: BATCH_EXECUTOR_ABI,
      data: baseTransactions[0].data as `0x${string}`,
    })
    expect(args[0]).toHaveLength(batchCalls.length)
  })
})

describe('uniswapV4SwapSubmitSaga on a wallet without our code', () => {
  it('sends nothing and fails the swap', async () => {
    await expectSaga(uniswapV4SwapSubmitSaga, action)
      .withState(store.getState())
      .provide([
        [matchers.call.fn(publicClient[Network.Celo].getCode), '0x'],
        ...providers({ status: 'success', transactionHash: swapHash, blockNumber: BigInt(1) }),
      ] as any)
      .not.call.fn(sendPreparedTransactions)
      .put(swapError('v4-swap-id'))
      .run()
  })
})

describe('uniswapV4SwapSubmitSaga receipt wait', () => {
  it('keeps the swap pending when the receipt wait fails after broadcast', async () => {
    await expectSaga(uniswapV4SwapSubmitSaga, action)
      .withState(store.getState())
      .provide(providers(throwError(new Error('Timed out while waiting for transaction'))) as any)
      .put(swapPending('v4-swap-id'))
      .not.put(swapError('v4-swap-id'))
      .not.put.actionType(swapSuccess.type)
      .run()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('fails the swap when the receipt says it reverted', async () => {
    await expectSaga(uniswapV4SwapSubmitSaga, action)
      .withState(store.getState())
      .provide(
        providers({
          status: 'reverted',
          transactionHash: swapHash,
          blockNumber: BigInt(1),
        }) as any
      )
      .put(swapError('v4-swap-id'))
      .not.put(swapPending('v4-swap-id'))
      .run()
    expect(navigate).not.toHaveBeenCalled()
  })
})
