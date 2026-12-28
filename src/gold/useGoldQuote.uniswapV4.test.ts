import BigNumber from 'bignumber.js'
import { BATCH_EXECUTOR_ABI } from 'src/dollarsSpend/batchExecutorAbi'
import { SIMPLE_7702_ACCOUNT_ABI } from 'src/swap/activation/batchCall'
import networkConfig from 'src/web3/networkConfig'
import { __TESTING__ } from 'src/gold/useGoldQuote'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  SwapQuoteGuardError,
  isNoGoodPriceError,
  noGoodPriceMaxSellAmount,
} from 'src/swap/quoteGuards'
import { SwapTransaction } from 'src/swap/types'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import { Address, decodeFunctionData, encodeFunctionData, erc20Abi, getAddress } from 'viem'

jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))

const { createSwapTransactionsFromQuote, fetchBackendQuote } = __TESTING__

const WALLET = '0x1111111111111111111111111111111111111111'
const OTHER = '0x9999999999999999999999999999999999999999'
const COPM = '0x8a567e2ae79ca692bd748ab832081c45de4041ea'
const XAUT0 = '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff'
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
const UNIVERSAL_ROUTER = '0x8b844f885672f333bc0042cb669255f93a4c1e6b'
const MENTO_ROUTER = '0x4861840C2EfB2b98312B0aE34d86fD73E8f9B6f6'
const SELL = '3500000000000000000000'

const copm = {
  tokenId: `celo-mainnet:${COPM}`,
  address: COPM,
  networkId: NetworkId['celo-mainnet'],
  decimals: 18,
  symbol: 'COPm',
  balance: new BigNumber(10000),
} as unknown as TokenBalance
const xaut0 = {
  tokenId: `celo-mainnet:${XAUT0}`,
  address: XAUT0,
  networkId: NetworkId['celo-mainnet'],
  decimals: 6,
  symbol: 'XAUt0',
} as unknown as TokenBalance

const approveCall = {
  to: COPM,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [PERMIT2 as Address, BigInt(SELL)],
  }),
  value: '0',
}
const executeCall = { to: UNIVERSAL_ROUTER, data: '0x3593564c', value: '0' }

const v4Tx = {
  swapType: 'same-chain',
  allowanceTarget: PERMIT2,
  to: UNIVERSAL_ROUTER,
  from: WALLET,
  data: '0x',
  value: '0',
  gas: '0',
  sellAmount: SELL,
  buyAmount: '250',
  price: '0.07',
  guaranteedPrice: '0.069',
  appFeePercentageIncludedInPrice: '0.5',
  estimatedPriceImpact: '0.1',
} as unknown as SwapTransaction

const designator = (address: string) => `0xef0100${address.slice(2).toLowerCase()}`

beforeEach(() => {
  jest.clearAllMocks()
  jest
    .spyOn(publicClient.celo, 'readContract')
    .mockResolvedValue(BigInt('100000000000000000000000') as never)
  jest
    .spyOn(publicClient.celo, 'getCode')
    .mockResolvedValue(designator(networkConfig.batchExecutorAddressCelo) as never)
})

describe('createSwapTransactionsFromQuote on uniswap-v4', () => {
  it('turns batch calls into one BatchExecutor call to the wallet itself', async () => {
    const { baseTransactions } = await createSwapTransactionsFromQuote(copm, v4Tx, WALLET, SELL, [
      approveCall,
      executeCall,
    ])
    expect(baseTransactions).toHaveLength(1)
    const [tx] = baseTransactions
    expect(tx.to).toBe(WALLET)
    expect(tx.value).toBe(BigInt(0))
    const decoded = decodeFunctionData({ abi: BATCH_EXECUTOR_ABI, data: tx.data! })
    expect(decoded.functionName).toBe('execute')
    expect(decoded.args[0]).toEqual([
      { target: getAddress(COPM), value: BigInt(0), data: approveCall.data },
      { target: getAddress(UNIVERSAL_ROUTER), value: BigInt(0), data: executeCall.data },
    ])
  })

  it('turns batch calls into executeBatch for a wallet on Simple7702Account', async () => {
    jest
      .spyOn(publicClient.celo, 'getCode')
      .mockResolvedValue(designator(networkConfig.simple7702AccountCelo) as never)
    const { baseTransactions } = await createSwapTransactionsFromQuote(copm, v4Tx, WALLET, SELL, [
      approveCall,
      executeCall,
    ])
    expect(baseTransactions).toHaveLength(1)
    const decoded = decodeFunctionData({
      abi: SIMPLE_7702_ACCOUNT_ABI,
      data: baseTransactions[0].data!,
    })
    expect(decoded.functionName).toBe('executeBatch')
    expect(decoded.args[0]).toEqual([
      { target: getAddress(COPM), value: BigInt(0), data: approveCall.data },
      { target: getAddress(UNIVERSAL_ROUTER), value: BigInt(0), data: executeCall.data },
    ])
  })

  it('refuses batch calls for a wallet that is not activated', async () => {
    jest.spyOn(publicClient.celo, 'getCode').mockResolvedValue('0x' as never)
    await expect(
      createSwapTransactionsFromQuote(copm, v4Tx, WALLET, SELL, [approveCall, executeCall])
    ).rejects.toThrow('batch needs an activated wallet (none)')
  })

  it('leaves the swap out on the Permit2 route, so it is built at send time', async () => {
    const { baseTransactions } = await createSwapTransactionsFromQuote(copm, v4Tx, WALLET, SELL)
    expect(baseTransactions).toEqual([])
  })

  it('adds the approve first on the Permit2 route when the allowance is short', async () => {
    jest.spyOn(publicClient.celo, 'readContract').mockResolvedValue(BigInt(0) as never)
    const { baseTransactions } = await createSwapTransactionsFromQuote(copm, v4Tx, WALLET, SELL)
    expect(baseTransactions.map((t) => t.to)).toEqual([COPM])
  })

  it('sends only the batch when a quote has real calldata and batch calls', async () => {
    jest.spyOn(publicClient.celo, 'readContract').mockResolvedValue(BigInt(0) as never)
    const mentoTx = { ...v4Tx, to: MENTO_ROUTER, allowanceTarget: MENTO_ROUTER, data: '0x6cc6bc16' }
    const feeTransfer = { to: COPM, data: '0xa9059cbb', value: '0' }
    const routerCall = { to: MENTO_ROUTER, data: '0x6cc6bc16', value: '0' }
    const { baseTransactions } = await createSwapTransactionsFromQuote(
      copm,
      mentoTx as SwapTransaction,
      WALLET,
      SELL,
      [feeTransfer, approveCall, routerCall]
    )
    expect(baseTransactions).toHaveLength(1)
    expect(baseTransactions[0].to).toBe(WALLET)
    const decoded = decodeFunctionData({ abi: BATCH_EXECUTOR_ABI, data: baseTransactions[0].data! })
    expect(decoded.args[0]).toHaveLength(3)
  })
})

describe('fetchBackendQuote guard', () => {
  function mockQuote(tx: Partial<SwapTransaction>, details: Record<string, unknown> = {}) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          unvalidatedSwapTransaction: { ...v4Tx, ...tx },
          details: {
            swapProvider: 'uniswap-v4',
            worstCaseSellAmount: SELL,
            guaranteedBuyAmount: '249',
            ...details,
          },
        }),
    } as Response)
  }

  it("keeps the backend's price refusal, so the screen can offer a smaller amount", async () => {
    const body = {
      error: 'squid_unavailable',
      message: 'squid upstream unavailable',
      route: 'COPm->XAUt0',
      fallback_hint: null,
      retry_after_seconds: null,
      code: 'swap_unavailable',
      providers_tried: ['squid', 'uniswap-v4', 'uniswap-v3', 'mento'],
      reason: 'price_impact_too_high',
      price_impact: {
        max_bps: 500,
        rejected: [{ provider: 'uniswap-v4', impact_bps: 730, max_bps: 500 }],
        max_sell_amount_estimate: '172164566',
      },
    }
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 502,
      text: async () => JSON.stringify(body),
    } as Response)
    const error = await fetchBackendQuote(copm, xaut0, new BigNumber(3500), WALLET).catch(
      (e: unknown) => e
    )
    expect(isNoGoodPriceError(error)).toBe(true)
    expect(noGoodPriceMaxSellAmount(error)).toBe('172164566')
  })

  it('does not call every provider down a price refusal', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 502,
      text: async () =>
        JSON.stringify({
          error: 'squid_unavailable',
          message: 'squid upstream unavailable',
          route: 'COPm->XAUt0',
          fallback_hint: null,
          retry_after_seconds: null,
          code: 'swap_unavailable',
          providers_tried: ['squid', 'uniswap-v4', 'uniswap-v3', 'mento'],
        }),
    } as Response)
    const error = await fetchBackendQuote(copm, xaut0, new BigNumber(3500), WALLET).catch(
      (e: unknown) => e
    )
    expect(isNoGoodPriceError(error)).toBe(false)
  })

  it('passes a v4 batch quote through', async () => {
    mockQuote({}, { batchCalls: [approveCall, executeCall] })
    const result = await fetchBackendQuote(copm, xaut0, new BigNumber(3500), WALLET)
    expect(result.swapProvider).toBe('uniswap-v4')
    expect(result.batchCalls).toHaveLength(2)
    expect(captureBusinessError).not.toHaveBeenCalled()
  })

  it('refuses a target outside the allowlist and reports it once', async () => {
    mockQuote({ to: OTHER }, { batchCalls: [approveCall, executeCall] })
    await expect(
      fetchBackendQuote(copm, xaut0, new BigNumber(3500), WALLET)
    ).rejects.toBeInstanceOf(SwapQuoteGuardError)
    expect(captureBusinessError).toHaveBeenCalledTimes(1)
    expect(captureBusinessError).toHaveBeenCalledWith(
      expect.any(SwapQuoteGuardError),
      expect.objectContaining({
        feature: 'gold',
        provider: 'uniswap-v4',
        action: 'quote_guard_failed',
        errorCode: 'target_not_allowed',
      })
    )
  })

  it('refuses a batch call to an unknown contract', async () => {
    mockQuote({}, { batchCalls: [approveCall, { ...executeCall, to: OTHER }] })
    await expect(fetchBackendQuote(copm, xaut0, new BigNumber(3500), WALLET)).rejects.toMatchObject(
      { reason: 'target_not_allowed' }
    )
  })
})
