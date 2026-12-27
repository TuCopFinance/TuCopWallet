import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { dynamic } from 'redux-saga-test-plan/providers'
import { STATIC_GAS_PADDING } from 'src/config'
import { addFeeCurrencyBreadcrumb } from 'src/sentry/breadcrumbs'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import {
  SpendBalanceShortError,
  lookupBroadcastTransaction,
  readLiveFeeCurrencyBalances,
} from 'src/viem/feeCurrencyAtSend'
import { TransactionRequest } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
import { getViemWallet } from 'src/web3/contracts'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { createMockStore } from 'test/utils'
import { mockAccount } from 'test/values'
import { keccak256 } from 'viem'
import { getTransactionCount } from 'viem/actions'

jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))
jest.mock('src/sentry/breadcrumbs', () => ({
  addFeeCurrencyBreadcrumb: jest.fn(),
  addTxSubmittedBreadcrumb: jest.fn(),
}))

const MAX_FEE_PER_GAS = BigInt(10_000_000_000)
jest.mock('src/viem/estimateFeesPerGas', () => ({
  estimateFeesPerGas: jest.fn(async () => ({
    maxFeePerGas: BigInt(10_000_000_000),
    maxPriorityFeePerGas: BigInt(1_000_000_000),
    baseFeePerGas: BigInt(5_000_000_000),
  })),
}))

const networkId = NetworkId['celo-mainnet']
const COPM = '0x8a567e2ae79ca692bd748ab832081c45de4041ea'
const USDM = '0x765de816845861e75a25fca122bb6898b8b1282a'
const USDC = '0xceba9300f2b948710d2653dd7b07f33a8b32118c'
const USDC_ADAPTER = '0x2f25deb3848c207fc8e0c34035b3ba7fc157602b'
const USDT = '0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e'
const USDT_ADAPTER = '0x0e2a3e05bc9a16f5292a6170456a710cb89c6f72'

function token(overrides: Partial<TokenBalance> & { symbol: string }): TokenBalance {
  return {
    tokenId: `celo-mainnet:${overrides.symbol}`,
    networkId,
    name: overrides.symbol,
    decimals: 18,
    address: null,
    balance: new BigNumber(0),
    priceUsd: null,
    lastKnownPriceUsd: null,
    ...overrides,
  } as TokenBalance
}

function feeCurrencies(balances: {
  CELO?: number
  COPm?: number
  USDm?: number
  USDC?: number
  USDT?: number
}): TokenBalance[] {
  return [
    token({ symbol: 'CELO', isNative: true, balance: new BigNumber(balances.CELO ?? 0) }),
    token({
      symbol: 'COPm',
      address: COPM,
      isFeeCurrency: true,
      balance: new BigNumber(balances.COPm ?? 0),
    }),
    token({
      symbol: 'USDm',
      address: USDM,
      isFeeCurrency: true,
      balance: new BigNumber(balances.USDm ?? 0),
    }),
    token({
      symbol: 'USDC',
      address: USDC,
      decimals: 6,
      feeCurrencyAdapterAddress: USDC_ADAPTER,
      feeCurrencyAdapterDecimals: 18,
      balance: new BigNumber(balances.USDC ?? 0),
    } as any),
    token({
      symbol: 'USDT',
      address: USDT,
      decimals: 6,
      feeCurrencyAdapterAddress: USDT_ADAPTER,
      feeCurrencyAdapterDecimals: 18,
      balance: new BigNumber(balances.USDT ?? 0),
    } as any),
  ]
}

// Prepared at quote time in CELO (no feeCurrency field).
const approveTx: TransactionRequest = {
  from: mockAccount,
  to: COPM,
  value: BigInt(0),
  data: '0x095ea7b3',
  gas: BigInt(60_000),
  maxFeePerGas: MAX_FEE_PER_GAS,
  maxPriorityFeePerGas: BigInt(1_000_000_000),
  _baseFeePerGas: BigInt(5_000_000_000),
}
const swapTx: TransactionRequest = {
  from: mockAccount,
  to: '0x00000000000000000000000000000000000000aa',
  value: BigInt(0),
  data: '0x3593564c',
  gas: BigInt(400_000),
  // Swap gas comes preset from the quote, so prepareTransactions tags it.
  _nativeGas: BigInt(400_000),
  maxFeePerGas: MAX_FEE_PER_GAS,
  maxPriorityFeePerGas: BigInt(1_000_000_000),
  _baseFeePerGas: BigInt(5_000_000_000),
}
// CELO needed for the swap at its max fee: 400k * 10 gwei = 0.004 CELO.

// Repricing preset gas into a non-native currency adds padding + 25% buffer
// to the native gas (the prepareTransactions rule), never on top of a
// previous reprice.
const nonNativeGas = (gas: bigint) =>
  gas + BigInt(STATIC_GAS_PADDING) + (gas * BigInt(25)) / BigInt(100)

const insufficientFunds = () =>
  new Error('insufficient funds for gas * price + value: balance 1, tx cost 2')

describe('sendPreparedTransactions fee currency at send time', () => {
  let signed: any[] = []
  let sendResults: (Error | null)[] = []
  let liveReads: TokenBalance[][] = []
  let lookups: ('found' | 'not-found' | 'unknown')[] = []

  const wallet = {
    account: { address: mockAccount },
    signTransaction: jest.fn(async (request: any) => {
      signed.push(request)
      return `0x${signed.length.toString(16).padStart(4, '0')}` as `0x${string}`
    }),
    sendRawTransaction: jest.fn(async ({ serializedTransaction }: any) => {
      const result = sendResults.shift()
      if (result) throw result
      return keccak256(serializedTransaction)
    }),
  }

  let txCountCalls = 0
  const provideCall = ({ fn }: { fn: any }, next: any) => {
    if (fn.name === 'delayP') return null
    if (fn === getTransactionCount) {
      txCountCalls += 1
      return txCountCalls === 1 ? 7 : 1_000_000
    }
    return next()
  }

  function run(txs: TransactionRequest[], options: any = {}) {
    return expectSaga(
      sendPreparedTransactions,
      getSerializablePreparedTransactions(txs),
      networkId,
      txs.map(() => () => null),
      false,
      'flow-fee-test',
      options
    )
      .withState(createMockStore({}).getState())
      .provide([
        { call: provideCall },
        [matchers.call.fn(getConnectedUnlockedAccount), mockAccount],
        [matchers.call.fn(getViemWallet), wallet],
        [matchers.select.selector(feeCurrenciesSelector), feeCurrencies({})],
        [
          matchers.call.fn(readLiveFeeCurrencyBalances),
          dynamic(() => {
            const next = liveReads.shift()
            if (!next) throw new Error('unexpected live balance read')
            return next
          }),
        ],
        [
          matchers.call.fn(lookupBroadcastTransaction),
          dynamic(() => {
            const next = lookups.shift()
            if (!next) throw new Error('unexpected broadcast lookup')
            return next
          }),
        ],
      ])
      .run()
  }

  beforeEach(() => {
    signed = []
    sendResults = []
    liveReads = []
    lookups = []
    txCountCalls = 0
    jest.clearAllMocks()
  })

  it('keeps CELO when the live balance covers both transactions', async () => {
    liveReads = [feeCurrencies({ CELO: 1 }), feeCurrencies({ CELO: 1 })]
    await run([approveTx, swapTx])
    expect(signed).toHaveLength(2)
    expect(signed[0].feeCurrency).toBeUndefined()
    expect(signed[1].feeCurrency).toBeUndefined()
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('pays the swap with Pesos when the approve used up the CELO', async () => {
    // Cache says 0.0045 CELO: enough at quote time for both. On chain, after
    // the approve, only 0.001 is left.
    liveReads = [
      feeCurrencies({ CELO: 0.0045, COPm: 100 }),
      feeCurrencies({ CELO: 0.001, COPm: 100 }),
    ]
    await run([approveTx, swapTx], {
      feature: 'swap',
      provider: 'uniswap-v4',
      spend: { tokenId: 'celo-mainnet:COPm', amount: new BigNumber(50) },
    })
    expect(signed).toHaveLength(2)
    expect(signed[0].feeCurrency).toBeUndefined()
    expect(signed[0].nonce).toBe(7)
    expect(signed[1].feeCurrency).toBe(COPM)
    expect(signed[1].gas).toBe(nonNativeGas(swapTx.gas!))
    expect(signed[1].nonce).toBe(8)
    // A switch is a breadcrumb, not a Sentry event.
    expect(addFeeCurrencyBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ symbol: 'COPm' }),
      { origin: 'swap:switch_at_send_from_CELO', stage: 'sent' }
    )
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('skips Pesos as fee when the swap spends almost all Pesos', async () => {
    liveReads = [feeCurrencies({ CELO: 0, COPm: 50, USDm: 5 })]
    await run([swapTx], {
      spend: { tokenId: 'celo-mainnet:COPm', amount: new BigNumber(50) },
    })
    expect(signed[0].feeCurrency).toBe(USDM)
  })

  it('refuses to sign when the Pesos balance is below the amount', async () => {
    liveReads = [feeCurrencies({ CELO: 1, COPm: 49 })]
    await expect(
      run([approveTx, swapTx], {
        spend: { tokenId: 'celo-mainnet:COPm', amount: new BigNumber(50) },
      })
    ).rejects.toThrow(SpendBalanceShortError)
    expect(signed).toHaveLength(0)
  })

  it('refuses to sign a swap paying its fee in Pesos when amount + fee do not fit', async () => {
    // The store gold buys: only Pesos, fee in Pesos, amount = almost all of it.
    const swapTxInPesos = {
      ...swapTx,
      feeCurrency: COPM,
      gas: nonNativeGas(swapTx.gas!),
    } as TransactionRequest
    liveReads = [feeCurrencies({ COPm: 50.001 })]
    await expect(
      run([swapTxInPesos], {
        spend: { tokenId: 'celo-mainnet:COPm', amount: new BigNumber(50) },
      })
    ).rejects.toThrow(SpendBalanceShortError)
    expect(signed).toHaveLength(0)
  })

  it('retries in the order Pesos, USDm, USDC, USDT when the node rejects for gas', async () => {
    const all = feeCurrencies({ CELO: 1, COPm: 100, USDm: 100, USDC: 100, USDT: 100 })
    liveReads = [all, all, all, all, all]
    sendResults = [
      insufficientFunds(),
      insufficientFunds(),
      insufficientFunds(),
      insufficientFunds(),
    ]
    lookups = ['not-found', 'not-found', 'not-found', 'not-found']

    const result = await run([swapTx], { feature: 'swap', provider: 'squid' })

    expect(signed.map((tx) => tx.feeCurrency)).toEqual([
      undefined,
      COPM,
      USDM,
      USDC_ADAPTER,
      USDT_ADAPTER,
    ])
    // Same nonce on every rebuild: at most one version can ever land.
    expect(new Set(signed.map((tx) => tx.nonce))).toEqual(new Set([7]))
    expect(result.returnValue).toEqual([keccak256('0x0005')])
    const reports = jest
      .mocked(captureBusinessError)
      .mock.calls.filter(([, context]) => context.action === 'send_insufficient_gas')
    expect(reports.map(([, context]) => context.extra?.feeCurrencyTried)).toEqual([
      'CELO',
      'COPm',
      'USDm',
      'USDC',
    ])
    expect(reports[0][1]).toEqual(
      expect.objectContaining({
        feature: 'swap',
        provider: 'squid',
        errorCode: 'insufficient_funds_for_gas',
        extra: expect.objectContaining({
          txHash: keccak256('0x0001'),
          broadcastLookup: 'not-found',
          CELO_balance: '1',
          COPm_balance: '100',
          CELO_max_fee: '0.004',
        }),
      })
    )
  })

  it('does not re-sign when the node already has the transaction', async () => {
    liveReads = [feeCurrencies({ CELO: 1, COPm: 100 })]
    sendResults = [insufficientFunds()]
    lookups = ['found']

    const result = await run([swapTx])

    expect(signed).toHaveLength(1)
    expect(result.returnValue).toEqual([keccak256('0x0001')])
  })

  it('treats the tx as pending when the node cannot say whether it has it', async () => {
    liveReads = [feeCurrencies({ CELO: 1, COPm: 100 })]
    sendResults = [insufficientFunds()]
    lookups = ['unknown']

    const result = await run([swapTx], { feature: 'swap', provider: 'squid' })

    expect(result.returnValue).toEqual([keccak256('0x0001')])
    expect(signed).toHaveLength(1)
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        action: 'send_insufficient_gas',
        extra: expect.objectContaining({ broadcastLookup: 'unknown', feeCurrencyTried: 'CELO' }),
      })
    )
  })

  it('does not retry other broadcast errors', async () => {
    liveReads = [feeCurrencies({ CELO: 1, COPm: 100 })]
    sendResults = [new Error('nonce too low')]
    lookups = ['not-found']

    await expect(run([swapTx])).rejects.toThrow('nonce too low')
    expect(signed).toHaveLength(1)
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('retries with the next fee currency when the node refuses Pesos as fee', async () => {
    const live = feeCurrencies({ CELO: 0, COPm: 100, USDm: 100 })
    liveReads = [live, live]
    sendResults = [new Error('fee currency not whitelisted')]
    lookups = ['not-found']

    const result = await run([swapTx])

    expect(signed.map((tx) => tx.feeCurrency)).toEqual([COPM, USDM])
    expect(new Set(signed.map((tx) => tx.nonce))).toEqual(new Set([7]))
    expect(result.returnValue).toEqual([keccak256('0x0002')])
  })

  it('keeps a refused send as pending when the node cannot say whether it has it', async () => {
    liveReads = [feeCurrencies({ CELO: 0, COPm: 100, USDm: 100 })]
    sendResults = [new Error('fee currency not whitelisted')]
    lookups = ['unknown']

    const result = await run([swapTx])

    expect(signed.map((tx) => tx.feeCurrency)).toEqual([COPM])
    expect(result.returnValue).toEqual([keccak256('0x0001')])
  })

  it('does not retry a fee currency refusal when paying with CELO', async () => {
    liveReads = [feeCurrencies({ CELO: 1, COPm: 100 })]
    sendResults = [new Error('fee currency not whitelisted')]
    lookups = ['not-found']

    await expect(run([swapTx])).rejects.toThrow('fee currency not whitelisted')
    expect(signed).toHaveLength(1)
  })

  it('stops when no fee currency is left', async () => {
    liveReads = [feeCurrencies({ CELO: 1 }), feeCurrencies({ CELO: 1 })]
    sendResults = [insufficientFunds()]
    lookups = ['not-found']

    await expect(run([swapTx])).rejects.toThrow('insufficient funds')
    expect(signed).toHaveLength(1)
  })
})
