import { combineReducers } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic, throwError } from 'redux-saga-test-plan/providers'
import { call } from 'redux-saga/effects'
import { Address, encodeAbiParameters, encodeEventTopics, encodeFunctionData, erc20Abi } from 'viem'
import {
  COPM_ADDRESS_CELO,
  MENTO_ROUTER_ADDRESS_CELO,
  MentoQuote,
  USDC_ADDRESS_CELO,
  encodeMentoSwap,
  minAmountOut,
} from 'src/bridgeramp/mentoRouter'
import {
  ExecuteBridgeRampSwapPayload,
  RampTransactionGuardError,
  SWAP_RECEIPT_TIMEOUT_MS,
  assertRampTransactions,
  assertBackendRampTransactions,
  approveStillCovers,
  checkWithdrawSwapSaga,
  executeBridgeRampSwap,
  executeBridgeRampSwapSaga,
  finishWithdrawSaga,
  swapPinReason,
  usdcSendPinReason,
} from 'src/bridgeramp/saga'
import bridgerampReducer, {
  swapBroadcast,
  swapConfirmed,
  swapFailed,
  swapSubmitting,
  withdrawTransferPlanned,
} from 'src/bridgeramp/slice'
import { buildBridgeDepositConversionCalls } from 'src/bridgeramp/swapCalls'
import { PERMIT2, UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { signAndBuildUniswapV4SwapTx } from 'src/swap/uniswapV4Saga'
import { Network, TokenTransactionTypeV2 } from 'src/transactions/types'
import { sendUsdcToBridgeWithdrawal, sendUsdcToBridgeWithdrawalSaga } from 'src/usdcramp/saga'
import { publicClient } from 'src/viem'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions, UnresolvedTransactionError } from 'src/viem/saga'
import {
  SentTxRecord,
  clearFlow,
  findRecordByIndexSelector,
  sentTransactionLogReducer,
} from 'src/viem/sentTransactionLog'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

jest.mock('src/swap/referencePrices', () => ({
  swapReferencePricesSelector: () => ({ goldPriceUsd: null, goldPriceFetchedAt: null }),
}))
jest.mock('src/utils/Logger')
jest.mock('src/sentry/captureBusinessError', () => ({ captureBusinessError: jest.fn() }))

const { captureBusinessError } = jest.requireMock('src/sentry/captureBusinessError') as {
  captureBusinessError: jest.Mock
}

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const LIQUIDATION = '0xe2d21f9bd38d4555c340395d31af39ee3b11a995'
const NOW = 1_791_600_000

const withdrawQuote: MentoQuote = {
  direction: 'copmToUsdc',
  amountIn: BigInt('800000000000000000000000'),
  amountOut: BigInt(247_338_318),
  amountInWhole: new BigNumber('800000'),
  amountOutWhole: new BigNumber('247.338318'),
  copPerUsd: new BigNumber('3234.44'),
  quotedAt: NOW - 30,
}

const depositQuote: MentoQuote = {
  direction: 'usdcToCopm',
  amountIn: BigInt(100_000_000),
  amountOut: BigInt('319000000000000000000000'),
  amountInWhole: new BigNumber('100'),
  amountOutWhole: new BigNumber('319000'),
  copPerUsd: new BigNumber('3190'),
  quotedAt: NOW - 5,
}

function toSerializable(calls: { to: string; data: string }[]): SerializableTransactionRequest[] {
  return calls.map((c) => ({
    from: USER,
    to: c.to as `0x${string}`,
    data: c.data as `0x${string}`,
    gas: '100000',
    maxFeePerGas: '10000000000',
  })) as SerializableTransactionRequest[]
}

// The direct pair (output straight to an address) the guard still supports.
const withdrawTxs = toSerializable([
  {
    to: COPM_ADDRESS_CELO,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [MENTO_ROUTER_ADDRESS_CELO, withdrawQuote.amountIn],
    }),
  },
  encodeMentoSwap({
    direction: 'copmToUsdc',
    amountIn: withdrawQuote.amountIn,
    amountOutMin: minAmountOut(withdrawQuote, 50),
    recipient: LIQUIDATION,
    deadline: BigInt(NOW + 600),
  }),
])
const depositTxs = toSerializable(
  buildBridgeDepositConversionCalls({ quote: depositQuote, user: USER, now: NOW })
)

const withdrawPayload: ExecuteBridgeRampSwapPayload = {
  flowId: 'flow-1',
  direction: 'copmToUsdc',
  amountIn: withdrawQuote.amountIn.toString(),
  quotedAmountOut: withdrawQuote.amountOut.toString(),
  quotedAt: NOW - 30,
  recipient: LIQUIDATION,
  serializablePreparedTransactions: withdrawTxs,
}

describe('assertRampTransactions', () => {
  it('accepts the pair built by swapCalls for a withdraw', () => {
    expect(() =>
      assertRampTransactions(withdrawTxs, {
        direction: 'copmToUsdc',
        amountIn: withdrawQuote.amountIn,
        recipient: LIQUIDATION,
      })
    ).not.toThrow()
  })

  it('accepts the pair built by swapCalls for a deposit conversion', () => {
    expect(() =>
      assertRampTransactions(depositTxs, {
        direction: 'usdcToCopm',
        amountIn: depositQuote.amountIn,
        recipient: USER,
      })
    ).not.toThrow()
  })

  it('rejects a swap whose recipient is not the expected one', () => {
    expect(() =>
      assertRampTransactions(withdrawTxs, {
        direction: 'copmToUsdc',
        amountIn: withdrawQuote.amountIn,
        recipient: USER,
      })
    ).toThrow(RampTransactionGuardError)
  })

  it('rejects a mismatched amount', () => {
    expect(() =>
      assertRampTransactions(withdrawTxs, {
        direction: 'copmToUsdc',
        amountIn: withdrawQuote.amountIn + BigInt(1),
        recipient: LIQUIDATION,
      })
    ).toThrow('approve amount does not match amountIn')
  })

  it('rejects the wrong direction for the given transactions', () => {
    expect(() =>
      assertRampTransactions(depositTxs, {
        direction: 'copmToUsdc',
        amountIn: depositQuote.amountIn,
        recipient: USER,
      })
    ).toThrow('approve is not on the input token')
  })

  it('rejects an approve whose spender is not the Router', () => {
    const [approve, swap] = withdrawTxs
    const tampered = {
      ...approve,
      // approve(USER, amountIn)
      data: approve.data!.replace(
        MENTO_ROUTER_ADDRESS_CELO.slice(2).toLowerCase(),
        USER.slice(2).toLowerCase()
      ) as `0x${string}`,
    }
    expect(() =>
      assertRampTransactions([tampered, swap], {
        direction: 'copmToUsdc',
        amountIn: withdrawQuote.amountIn,
        recipient: LIQUIDATION,
      })
    ).toThrow('approve spender is not the Mento Router')
  })

  it('rejects a plain transfer disguised as the swap', () => {
    const [approve] = withdrawTxs
    expect(() =>
      assertRampTransactions([approve, { ...approve, to: MENTO_ROUTER_ADDRESS_CELO }], {
        direction: 'copmToUsdc',
        amountIn: withdrawQuote.amountIn,
        recipient: LIQUIDATION,
      })
    ).toThrow()
    expect(() =>
      assertRampTransactions([approve], {
        direction: 'copmToUsdc',
        amountIn: withdrawQuote.amountIn,
        recipient: LIQUIDATION,
      })
    ).toThrow('expected 2 transactions')
  })
})

const rootReducer = combineReducers({
  bridgeramp: bridgerampReducer,
  sentTransactionLog: sentTransactionLogReducer,
})

// Runs the swap saga against the real bridgeramp + sent-tx log reducers,
// optionally with records already logged for some flows.
function expectSwapSaga(payload: ExecuteBridgeRampSwapPayload, sentLog: SentTxRecord[] = []) {
  const byFlow: Record<string, SentTxRecord[]> = {}
  for (const record of sentLog) {
    byFlow[record.flowId] = [...(byFlow[record.flowId] ?? []), record]
  }
  const state: ReturnType<typeof rootReducer> = {
    ...rootReducer(undefined, { type: 'init' }),
    sentTransactionLog: { byFlow },
  }
  return expectSaga(executeBridgeRampSwapSaga, executeBridgeRampSwap(payload)).withReducer(
    rootReducer,
    state
  )
}

describe('executeBridgeRampSwapSaga', () => {
  const standby = jest.fn()
  const sendArgs = jest.fn()
  const sendProvider = [
    matchers.call.fn(sendPreparedTransactions),
    dynamic(({ args: [txs, , handlers, isGasSubsidized, flowId] }) => {
      sendArgs({ isGasSubsidized, flowId })
      return (txs as any[]).map((_tx, i) => {
        const hash = `0x${i + 1}`
        standby(handlers[i](hash, 'fee-token'))
        return hash
      })
    }),
  ] as const

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000)
  })

  it('broadcasts approve + swap and confirms on a successful receipt', async () => {
    await expectSwapSaga(withdrawPayload)
      .provide([
        sendProvider as any,
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success' },
        ],
      ])
      .put(
        swapSubmitting({
          flowId: 'flow-1',
          direction: 'copmToUsdc',
          amountIn: withdrawPayload.amountIn,
          quotedAmountOut: withdrawPayload.quotedAmountOut,
          recipient: LIQUIDATION,
        })
      )
      .put(swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
      .put(clearFlow({ flowId: 'bridgeramp-flow-1' }))
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()

    expect(sendArgs).toHaveBeenCalledWith({ isGasSubsidized: false, flowId: 'bridgeramp-flow-1' })
    expect(standby).toHaveBeenCalledTimes(2)
    expect(standby.mock.calls[0][0]).toMatchObject({
      type: TokenTransactionTypeV2.Approval,
      tokenId: networkConfig.copmTokenId,
      approvedAmount: '800000',
      transactionHash: '0x1',
      feeCurrencyId: 'fee-token',
    })
    expect(standby.mock.calls[1][0]).toMatchObject({
      type: TokenTransactionTypeV2.Sent,
      amount: { value: '-800000', tokenId: networkConfig.copmTokenId },
      address: LIQUIDATION,
      transactionHash: '0x2',
    })
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('records a deposit conversion as a swap back into the wallet', async () => {
    const payload: ExecuteBridgeRampSwapPayload = {
      flowId: 'flow-1',
      direction: 'usdcToCopm',
      amountIn: depositQuote.amountIn.toString(),
      quotedAmountOut: depositQuote.amountOut.toString(),
      quotedAt: NOW - 5,
      recipient: USER,
      serializablePreparedTransactions: depositTxs,
    }
    await expectSwapSaga(payload)
      .provide([
        sendProvider as any,
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success' },
        ],
      ])
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()

    expect(standby.mock.calls[1][0]).toMatchObject({
      type: TokenTransactionTypeV2.SwapTransaction,
      inAmount: { value: '319000', tokenId: networkConfig.copmTokenId },
      outAmount: { value: '100', tokenId: networkConfig.usdcTokenId },
    })
  })

  it('marks the swap failed when the receipt says reverted', async () => {
    await expectSwapSaga(withdrawPayload)
      .provide([
        sendProvider as any,
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'reverted' },
        ],
      ])
      .put(swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
      // Mined: a retry of the same flow must sign again, not replay 0x2.
      .put(clearFlow({ flowId: 'bridgeramp-flow-1' }))
      .put(swapFailed({ code: 'reverted' }))
      .not.put.actionType(swapConfirmed.type)
      .run()
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ feature: 'bridgeramp', provider: 'mento', action: 'swap_reverted' })
    )
  })

  it('marks the swap failed when broadcasting throws, without touching the chain', async () => {
    await expectSwapSaga(withdrawPayload)
      .provide([
        [matchers.call.fn(sendPreparedTransactions), throwError(new Error('user cancelled'))],
      ])
      .put(swapFailed({ code: 'broadcast_failed' }))
      .not.put.actionType(swapBroadcast.type)
      .run()
  })

  it('keeps the sent record and reports receipt_unknown when the receipt cannot be read', async () => {
    await expectSwapSaga(withdrawPayload)
      .provide([
        sendProvider as any,
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          throwError(new Error('rpc timeout')),
        ],
      ])
      .put(swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
      .put(swapFailed({ code: 'receipt_unknown' }))
      .not.put(clearFlow({ flowId: 'bridgeramp-flow-1' }))
      .run()
  })

  it('reports receipt_unknown when sending throws after the swap was logged', async () => {
    // Nothing logged before sending; sendPreparedTransactions logged the swap
    // and then threw (e.g. the mempool poll failed).
    let lookups = 0
    await expectSwapSaga(withdrawPayload)
      .provide([
        [matchers.call.fn(sendPreparedTransactions), throwError(new Error('mempool poll failed'))],
        [
          matchers.select.selector(findRecordByIndexSelector),
          dynamic(() =>
            lookups++ === 0
              ? undefined
              : { flowId: 'bridgeramp-flow-1', index: 1, nonce: 8, hash: '0x2', status: 'pending' }
          ),
        ],
      ])
      .put(swapFailed({ code: 'receipt_unknown' }))
      .not.put.actionType(swapBroadcast.type)
      .run()
  })

  it('waits for an already broadcast swap instead of signing again', async () => {
    const flowId = 'bridgeramp-flow-1'
    const { storeState } = await expectSwapSaga(
      // Old quote and no transactions: nothing new may be signed anyway.
      { ...withdrawPayload, quotedAt: NOW - 3600, serializablePreparedTransactions: [] },
      [
        { flowId, index: 0, nonce: 7, hash: '0xa', status: 'pending' },
        { flowId, index: 1, nonce: 8, hash: '0xb', status: 'pending' },
      ]
    )
      .provide([
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0xb',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success' },
        ],
      ])
      .not.call.fn(sendPreparedTransactions)
      .put(swapBroadcast({ approveTxHash: '0xa', swapTxHash: '0xb', resumed: true }))
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()
    expect(storeState.sentTransactionLog.byFlow[flowId]).toBeUndefined()
  })

  it('signs a new withdrawal to the same address even with the last one still logged', async () => {
    // Same reusable address, previous attempt never re-awaited: its records
    // are still pending under that attempt's flowId.
    const previous = 'bridgeramp-wdr_1:attempt-1'
    await expectSwapSaga({ ...withdrawPayload, flowId: 'wdr_1:attempt-2' }, [
      { flowId: previous, index: 0, nonce: 7, hash: '0xa', status: 'pending' },
      { flowId: previous, index: 1, nonce: 8, hash: '0xb', status: 'pending' },
    ])
      .provide([
        sendProvider as any,
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success' },
        ],
      ])
      .put(swapBroadcast({ approveTxHash: '0x1', swapTxHash: '0x2' }))
      .run()
    expect(sendArgs).toHaveBeenCalledWith({
      isGasSubsidized: false,
      flowId: 'bridgeramp-wdr_1:attempt-2',
    })
  })

  it('checks a swap from its stored hash when the log no longer has it, without signing', async () => {
    await expectSwapSaga({
      ...withdrawPayload,
      quotedAt: 0,
      serializablePreparedTransactions: [],
      waitOnly: { swapTxHash: '0xb' },
    })
      .provide([
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0xb',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success' },
        ],
      ])
      .not.call.fn(sendPreparedTransactions)
      .put(swapBroadcast({ approveTxHash: null, swapTxHash: '0xb', resumed: true }))
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()
  })

  it('a status check trusts a logged swap whose earlier receipt wait failed', async () => {
    const flowId = 'bridgeramp-flow-1'
    await expectSwapSaga(
      { ...withdrawPayload, serializablePreparedTransactions: [], waitOnly: { swapTxHash: null } },
      [{ flowId, index: 1, nonce: 8, hash: '0xb', status: 'failed' }]
    )
      .provide([
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0xb',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success' },
        ],
      ])
      .not.call.fn(sendPreparedTransactions)
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()
  })

  it('a status check with nothing broadcast fails without signing', async () => {
    await expectSwapSaga({
      ...withdrawPayload,
      serializablePreparedTransactions: [],
      waitOnly: { swapTxHash: null },
    })
      .not.call.fn(sendPreparedTransactions)
      .put(swapFailed({ code: 'broadcast_failed' }))
      .run()
  })

  it('refuses a stale quote before signing anything', async () => {
    await expectSwapSaga({ ...withdrawPayload, quotedAt: NOW - 121 })
      .put(swapFailed({ code: 'stale_quote' }))
      .not.call.fn(sendPreparedTransactions)
      .run()
  })

  it('refuses transactions that do not match the declared recipient', async () => {
    await expectSwapSaga({ ...withdrawPayload, recipient: USER })
      .put(swapFailed({ code: 'invalid_recipient' }))
      .not.call.fn(sendPreparedTransactions)
      .run()
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(RampTransactionGuardError),
      expect.objectContaining({ action: 'swap_guard_rejected' })
    )
  })

  it('refuses transactions whose input token does not match the direction', async () => {
    await expectSwapSaga({
      ...withdrawPayload,
      serializablePreparedTransactions: [
        { ...withdrawTxs[0], to: USDC_ADDRESS_CELO },
        withdrawTxs[1],
      ],
    })
      .put(swapFailed({ code: 'invalid_recipient' }))
      .not.call.fn(sendPreparedTransactions)
      .run()
    // sanity: the untampered pair is on COPm
    expect(withdrawTxs[0].to).toBe(COPM_ADDRESS_CELO)
  })
})

describe('checkWithdrawSwapSaga', () => {
  const withdrawal = { id: 'wdr_1', deposit: { address: LIQUIDATION } } as any

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000)
  })

  function reviewState(swapTxHash: string | null) {
    const base = rootReducer(undefined, { type: 'init' })
    return {
      ...base,
      bridgeramp: {
        ...base.bridgeramp,
        withdraw: {
          ...base.bridgeramp.withdraw,
          status: 'review' as const,
          withdrawal,
          attemptId: 'a1',
          copmAmountIn: withdrawPayload.amountIn,
          swapTxHash,
        },
      },
    }
  }

  it('waits for the stored swap without a new quote and moves on once it confirms', async () => {
    const { storeState } = await expectSaga(checkWithdrawSwapSaga)
      .withReducer(rootReducer, reviewState('0xb'))
      .provide([
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0xb',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success' },
        ],
      ])
      .not.call.fn(sendPreparedTransactions)
      .put(
        swapSubmitting({
          flowId: 'wdr_1:a1',
          direction: 'copmToUsdc',
          amountIn: withdrawPayload.amountIn,
          quotedAmountOut: '0',
          recipient: LIQUIDATION,
        })
      )
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()
    expect(storeState.bridgeramp.swap).toMatchObject({
      status: 'confirmed',
      recipient: LIQUIDATION,
    })
  })

  it('does nothing outside the review step', async () => {
    const state = reviewState('0xb')
    state.bridgeramp.withdraw.status = 'awaiting_payout' as any
    await expectSaga(checkWithdrawSwapSaga)
      .withReducer(rootReducer, state)
      .not.call.fn(executeBridgeRampSwapSaga)
      .run()
  })
})

// ---------------------------------------------------------------------------
// Pesos withdraw through the wallet: swap into the wallet, then send exactly
// the reviewed USDC on to the withdrawal address.
// ---------------------------------------------------------------------------

const SQUID_ROUTER_CELO = '0xce16F69375520ab01377ce7B88f5BA8C48F8D666'
const SQUID_COPM_IN = BigInt('200000000000000000000000')
const TRANSFER_USDC = '53700000'

function usdcTransferLog(to: string, value: bigint) {
  return {
    address: USDC_ADDRESS_CELO,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: 'Transfer',
      args: { from: SQUID_ROUTER_CELO, to: to as `0x${string}` },
    }),
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
    blockNumber: BigInt(1),
    transactionHash: '0x2',
    logIndex: 0,
  }
}

const squidTxs = toSerializable([
  {
    to: COPM_ADDRESS_CELO,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [SQUID_ROUTER_CELO, SQUID_COPM_IN],
    }),
  },
  {
    to: SQUID_ROUTER_CELO,
    data: `0x846a1bc6${'0'.repeat(24)}${USER.slice(2).toLowerCase()}`,
  },
])

const squidPayload: ExecuteBridgeRampSwapPayload = {
  flowId: 'wdr_1:a1',
  direction: 'copmToUsdc',
  route: 'backend',
  provider: 'squid',
  amountIn: SQUID_COPM_IN.toString(),
  quotedAmountOut: '53970000',
  quotedAt: NOW - 10,
  recipient: USER,
  transferUsdc: TRANSFER_USDC,
  serializablePreparedTransactions: squidTxs,
}

describe('assertBackendRampTransactions', () => {
  const expected = { amountIn: SQUID_COPM_IN, recipient: USER as Address, provider: 'squid' }

  it('accepts approve to an allowed router and a router call from the wallet', () => {
    expect(() => assertBackendRampTransactions(squidTxs, expected)).not.toThrow()
    expect(() => assertBackendRampTransactions([squidTxs[1]], expected)).not.toThrow()
  })

  it('refuses another wallet, a bigger approve, a router off the list or a native value', () => {
    expect(() =>
      assertBackendRampTransactions(squidTxs, { ...expected, recipient: LIQUIDATION as Address })
    ).toThrow('swap is not from the wallet')
    expect(() =>
      assertBackendRampTransactions(squidTxs, { ...expected, amountIn: SQUID_COPM_IN - BigInt(1) })
    ).toThrow('approve above the amount sold')
    expect(() =>
      assertBackendRampTransactions(
        [squidTxs[0], { ...squidTxs[1], to: MENTO_ROUTER_ADDRESS_CELO }],
        expected
      )
    ).toThrow('router not allowed for squid')
    expect(() =>
      assertBackendRampTransactions(squidTxs, { ...expected, provider: 'uniswap-v3' })
    ).toThrow('router not allowed for uniswap-v3')
    expect(() =>
      assertBackendRampTransactions([squidTxs[0], { ...squidTxs[1], value: '1' } as any], expected)
    ).toThrow('swap carries value')
  })
})

describe('pesos withdraw through the wallet', () => {
  const withdrawal = {
    id: 'wdr_1',
    deposit: { address: LIQUIDATION },
  } as any
  const sendProvider = [
    matchers.call.fn(sendPreparedTransactions),
    dynamic(({ args: [txs] }) => (txs as any[]).map((_tx, i) => `0x${i + 1}`)),
  ] as const

  function state(withdrawOverrides: Record<string, unknown> = {}) {
    const base = rootReducer(undefined, { type: 'init' })
    return {
      ...base,
      bridgeramp: {
        ...base.bridgeramp,
        withdraw: {
          ...base.bridgeramp.withdraw,
          status: 'review' as const,
          withdrawal,
          attemptId: 'a1',
          copmAmountIn: SQUID_COPM_IN.toString(),
          ...withdrawOverrides,
        },
      },
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000)
  })

  it('swaps into the wallet, then sends exactly the reviewed USDC on', async () => {
    const { storeState } = await expectSaga(
      executeBridgeRampSwapSaga,
      executeBridgeRampSwap(squidPayload)
    )
      .withReducer(rootReducer, state())
      .provide([
        sendProvider as any,
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success', logs: [usdcTransferLog(USER, BigInt(53_950_000))] },
        ],
        [matchers.call.fn(sendUsdcToBridgeWithdrawalSaga), undefined],
      ])
      .put(withdrawTransferPlanned({ usdc: TRANSFER_USDC }))
      .put(swapConfirmed({ confirmedAt: NOW }))
      .call(sendUsdcToBridgeWithdrawalSaga, sendUsdcToBridgeWithdrawal({ amount: TRANSFER_USDC }))
      .run()

    expect(storeState.bridgeramp.withdraw).toMatchObject({
      swapTxHash: '0x2',
      transferUsdc: TRANSFER_USDC,
      transferTxHash: null,
    })
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('sends nothing on when the swap paid the wallet less than the reviewed USDC', async () => {
    await expectSaga(executeBridgeRampSwapSaga, executeBridgeRampSwap(squidPayload))
      .withReducer(rootReducer, state())
      .provide([
        sendProvider as any,
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success', logs: [usdcTransferLog(LIQUIDATION, BigInt(53_950_000))] },
        ],
      ])
      .put(swapFailed({ code: 'invalid_recipient' }))
      .not.call.fn(sendUsdcToBridgeWithdrawalSaga)
      .not.put(swapConfirmed({ confirmedAt: NOW }))
      .run()
  })

  it('signs nothing when the route calls do not pay the wallet', async () => {
    await expectSaga(
      executeBridgeRampSwapSaga,
      executeBridgeRampSwap({ ...squidPayload, recipient: LIQUIDATION })
    )
      .withReducer(rootReducer, state())
      .put(swapFailed({ code: 'invalid_recipient' }))
      .not.call.fn(sendPreparedTransactions)
      .not.put(withdrawTransferPlanned({ usdc: TRANSFER_USDC }))
      .run()
  })

  describe('on a wallet without code (Permit2 two-pool route)', () => {
    const permit2: UniswapV4Permit2Metadata = {
      typedData: {
        domain: {
          name: 'Permit2',
          chainId: networkConfig.viemChain[Network.Celo].id,
          verifyingContract: PERMIT2,
        },
        types: {},
        primaryType: 'PermitSingle',
        message: {
          details: { token: COPM_ADDRESS_CELO, amount: SQUID_COPM_IN.toString() },
          spender: UNISWAP_UNIVERSAL_ROUTER,
          sigDeadline: '1',
        },
      },
      existingAllowance: { amount: '0', expiration: 0, nonce: 0 },
      buildTxUrl: '/api/swap/build-tx',
      buildTxRequest: {
        route: 'v4_v3',
        userAddress: USER,
        sellAmount: SQUID_COPM_IN.toString(),
        minBuyAmount: TRANSFER_USDC,
        deadline: '1',
        permitToken: COPM_ADDRESS_CELO,
        permitAmount: SQUID_COPM_IN.toString(),
        permitExpiration: 1,
        permitNonce: 0,
        permitSigDeadline: '1',
      },
    }
    const permit2Txs = toSerializable([
      {
        to: COPM_ADDRESS_CELO,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [PERMIT2, SQUID_COPM_IN],
        }),
      },
      { to: UNISWAP_UNIVERSAL_ROUTER, data: '0x' },
    ])
    const permit2Payload: ExecuteBridgeRampSwapPayload = {
      ...squidPayload,
      provider: 'uniswap-v4',
      serializablePreparedTransactions: permit2Txs,
      permit2,
    }
    const built = {
      from: USER,
      to: UNISWAP_UNIVERSAL_ROUTER,
      data: '0x3593564c00',
      value: BigInt(0),
    }

    it('signs the permit, sends the built router call, then the reviewed USDC', async () => {
      let sentTxs: any[] = []
      await expectSaga(executeBridgeRampSwapSaga, executeBridgeRampSwap(permit2Payload))
        .withReducer(rootReducer, state())
        .provide([
          [matchers.call.fn(signAndBuildUniswapV4SwapTx), built],
          [
            matchers.call.fn(sendPreparedTransactions),
            dynamic(({ args: [txs] }) => {
              sentTxs = txs as any[]
              return ['0x1', '0x2']
            }),
          ],
          [
            call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
              hash: '0x2',
              timeout: SWAP_RECEIPT_TIMEOUT_MS,
            }),
            { status: 'success', logs: [usdcTransferLog(USER, BigInt(53_950_000))] },
          ],
          [matchers.call.fn(sendUsdcToBridgeWithdrawalSaga), undefined],
        ])
        .call(signAndBuildUniswapV4SwapTx, permit2, Network.Celo)
        .put(swapConfirmed({ confirmedAt: NOW }))
        .call(sendUsdcToBridgeWithdrawalSaga, sendUsdcToBridgeWithdrawal({ amount: TRANSFER_USDC }))
        .run()
      expect(sentTxs).toEqual([permit2Txs[0], { ...permit2Txs[1], data: '0x3593564c00' }])
    })

    it.each([
      ['another target', { ...built, to: SQUID_ROUTER_CELO }],
      ['a value', { ...built, value: BigInt(1) }],
    ])('sends nothing when build-tx answers with %s', async (_label, answer) => {
      await expectSaga(executeBridgeRampSwapSaga, executeBridgeRampSwap(permit2Payload))
        .withReducer(rootReducer, state())
        .provide([[matchers.call.fn(signAndBuildUniswapV4SwapTx), answer]])
        .put(swapFailed({ code: 'broadcast_failed' }))
        .not.call.fn(sendPreparedTransactions)
        .not.put(withdrawTransferPlanned({ usdc: TRANSFER_USDC }))
        .run()
    })

    it('signs nothing when the permit would pay out less than the reviewed USDC', async () => {
      await expectSaga(
        executeBridgeRampSwapSaga,
        executeBridgeRampSwap({ ...permit2Payload, transferUsdc: '53700001' })
      )
        .withReducer(rootReducer, state())
        .put(swapFailed({ code: 'broadcast_failed' }))
        .not.call.fn(signAndBuildUniswapV4SwapTx)
        .not.call.fn(sendPreparedTransactions)
        .run()
    })
  })

  describe('a retry after the app closed between the approve and the swap', () => {
    const approveRecord = {
      flowId: 'bridgeramp-wdr_1:a1',
      index: 0,
      nonce: 7,
      hash: '0xa',
      status: 'confirmed',
    }
    const records = [
      matchers.select.selector(findRecordByIndexSelector),
      dynamic(({ args: [, index] }) => (index === 0 ? approveRecord : undefined)),
    ] as const
    const receipt = [
      call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
        hash: '0x2',
        timeout: SWAP_RECEIPT_TIMEOUT_MS,
      }),
      { status: 'success', logs: [usdcTransferLog(USER, BigInt(53_950_000))] },
    ] as const

    async function runRetry(covers: boolean) {
      const seen: string[] = []
      await expectSaga(executeBridgeRampSwapSaga, executeBridgeRampSwap(squidPayload))
        .withReducer((s: any, a: any) => {
          seen.push(a.type)
          return rootReducer(s, a)
        }, state())
        .provide([
          records as any,
          [matchers.call.fn(approveStillCovers), covers],
          [
            matchers.call.fn(sendPreparedTransactions),
            dynamic(({ args: [txs] }) => {
              seen.push('send')
              return (txs as any[]).map((_tx, i) => `0x${i + 1}`)
            }),
          ],
          receipt as any,
          [matchers.call.fn(sendUsdcToBridgeWithdrawalSaga), undefined],
        ])
        .call(approveStillCovers, squidTxs[0])
        .run()
      return seen
        .slice(0, seen.indexOf('send') + 1)
        .filter((t) => t === clearFlow.type || t === 'send')
    }

    it('signs the approve again when the new quote names another spender', async () => {
      // The flow is cleared before sending, so index 0 is signed fresh.
      expect(await runRetry(false)).toEqual([clearFlow.type, 'send'])
    })

    it('reuses the approve when it still covers the spender and the amount', async () => {
      expect(await runRetry(true)).toEqual(['send'])
    })

    it('never clears an approve whose swap may still land, and reports it unconfirmed', async () => {
      // The swap left and only its receipt wait failed: it may have spent the
      // approve, so the flow is kept and the send refuses to sign over it.
      await expectSaga(executeBridgeRampSwapSaga, executeBridgeRampSwap(squidPayload))
        .withReducer(rootReducer, state())
        .provide([
          [
            matchers.select.selector(findRecordByIndexSelector),
            dynamic(({ args: [, index] }) =>
              index === 0
                ? approveRecord
                : { ...approveRecord, index: 1, hash: '0xlost', status: 'failed' }
            ),
          ],
          [
            matchers.call.fn(sendPreparedTransactions),
            throwError(new UnresolvedTransactionError('0xlost')),
          ],
        ])
        .not.call.fn(approveStillCovers)
        .not.put(clearFlow({ flowId: 'bridgeramp-wdr_1:a1' }))
        .put(swapFailed({ code: 'receipt_unknown' }))
        .run()
    })

    it('reads the allowance on chain for the approve spender and amount', async () => {
      const read = jest.spyOn(publicClient[Network.Celo], 'readContract')
      read.mockResolvedValueOnce(SQUID_COPM_IN)
      await expect(approveStillCovers(squidTxs[0])).resolves.toBe(true)
      expect(read).toHaveBeenLastCalledWith(
        expect.objectContaining({
          address: COPM_ADDRESS_CELO,
          functionName: 'allowance',
          args: [USER, SQUID_ROUTER_CELO],
        })
      )
      // The old approve went to another spender: nothing set for this one.
      read.mockResolvedValueOnce(BigInt(0))
      await expect(approveStillCovers(squidTxs[0])).resolves.toBe(false)
      read.mockRejectedValueOnce(new Error('rpc down'))
      await expect(approveStillCovers(squidTxs[0])).resolves.toBe(false)
      read.mockRestore()
    })
  })

  it('after a restart, the automatic check only waits for the swap and never sends', async () => {
    await expectSaga(checkWithdrawSwapSaga)
      .withReducer(
        rootReducer,
        state({ swapTxHash: '0x2', transferUsdc: TRANSFER_USDC, transferTxHash: null })
      )
      .provide([
        [matchers.select.selector(walletAddressSelector), USER],
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success', logs: [usdcTransferLog(USER, BigInt(53_950_000))] },
        ],
      ])
      .not.call.fn(sendPreparedTransactions)
      .not.call.fn(sendUsdcToBridgeWithdrawalSaga)
      .put(swapConfirmed({ confirmedAt: NOW }))
      .run()
  })

  it('finishing after a restart waits for the swap and then sends the USDC on', async () => {
    await expectSaga(finishWithdrawSaga)
      .withReducer(
        rootReducer,
        state({ swapTxHash: '0x2', transferUsdc: TRANSFER_USDC, transferTxHash: null })
      )
      .provide([
        [matchers.select.selector(walletAddressSelector), USER],
        [
          call([publicClient[Network.Celo], 'waitForTransactionReceipt'], {
            hash: '0x2',
            timeout: SWAP_RECEIPT_TIMEOUT_MS,
          }),
          { status: 'success', logs: [usdcTransferLog(USER, BigInt(53_950_000))] },
        ],
        [matchers.call.fn(sendUsdcToBridgeWithdrawalSaga), undefined],
      ])
      .not.call.fn(sendPreparedTransactions)
      .call(sendUsdcToBridgeWithdrawalSaga, sendUsdcToBridgeWithdrawal({ amount: TRANSFER_USDC }))
      .run()
  })

  it('a transfer already broadcast is only waited for, never signed again', async () => {
    await expectSaga(checkWithdrawSwapSaga)
      .withReducer(
        rootReducer,
        state({ swapTxHash: '0x2', transferUsdc: TRANSFER_USDC, transferTxHash: '0x9' })
      )
      .provide([[matchers.call.fn(sendUsdcToBridgeWithdrawalSaga), undefined]])
      .call(
        sendUsdcToBridgeWithdrawalSaga,
        sendUsdcToBridgeWithdrawal({ amount: TRANSFER_USDC, waitOnly: { txHash: '0x9' } })
      )
      .not.call.fn(executeBridgeRampSwapSaga)
      .run()
  })
})

describe('PIN subtitles', () => {
  it('says how many pesos a withdraw swap takes out', () => {
    expect(
      swapPinReason(
        executeBridgeRampSwap({
          flowId: 'f',
          direction: 'copmToUsdc',
          amountIn: '150000000000000000000000',
          quotedAmountOut: '1',
          quotedAt: 0,
          recipient: '0x0000000000000000000000000000000000000001',
          serializablePreparedTransactions: [],
        } as any)
      )
    ).toBe('pinReason.withdraw, {"amount":"COP$150.000"}')
  })

  it('shows nothing for a check that signs nothing', () => {
    expect(
      swapPinReason(
        executeBridgeRampSwap({
          direction: 'copmToUsdc',
          amountIn: '1',
          waitOnly: { swapTxHash: null },
        } as any)
      )
    ).toBeUndefined()
    expect(
      usdcSendPinReason(sendUsdcToBridgeWithdrawal({ amount: '1', waitOnly: { txHash: '0x1' } }))
    ).toBeUndefined()
  })

  it('says how many dollars the dollars withdraw sends', () => {
    expect(usdcSendPinReason(sendUsdcToBridgeWithdrawal({ amount: '60500000' }))).toBe(
      'pinReason.withdraw, {"amount":"US$60,50"}'
    )
  })
})
