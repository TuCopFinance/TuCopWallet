import BigNumber from 'bignumber.js'
import { decodeFunctionData, erc20Abi } from 'viem'
import {
  DepositRouteTokens,
  clearDepositProbeCache,
  probeDepositConversion,
  quoteDepositConversionRoute,
} from 'src/bridgeramp/depositRoute'
import {
  COPM_ADDRESS_CELO,
  MentoOracleUnavailableError,
  NoFairCopmPriceError,
  USDC_ADDRESS_CELO,
  quoteMentoSwap,
} from 'src/bridgeramp/mentoRouter'
import { SwapLossNeedsAcceptanceError, SwapQuoteGuardError } from 'src/swap/quoteGuards'
import { PERMIT2, SQUID_ROUTER, UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { Network } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'

jest.mock('src/utils/Logger')
jest.mock('src/swap/useSwapQuote', () => ({ fetchSwapQuoteForExecution: jest.fn() }))
jest.mock('src/bridgeramp/mentoRouter', () => ({
  ...jest.requireActual('src/bridgeramp/mentoRouter'),
  quoteMentoSwap: jest.fn(),
}))

const WALLET = '0x0000000000000000000000000000000000007e57'
const USDC_IN = BigInt(100_000_000)
// 100 USDC -> 395,000 COPm, at least 391,050 after 1% slippage.
const COPM_OUT = new BigNumber('395000').shiftedBy(18)
const COPM_MIN = new BigNumber('391050').shiftedBy(18)

const tokens = {
  usdcToken: { tokenId: 'celo-mainnet:usdc', priceUsd: new BigNumber(1) },
  copmToken: { tokenId: 'celo-mainnet:copm', priceUsd: new BigNumber(1).div(4000) },
  feeCurrencies: [],
} as unknown as DepositRouteTokens

function backendQuote(over: Record<string, unknown> = {}) {
  return {
    provider: 'squid',
    swapType: 'same-chain',
    buyTokenAddress: COPM_ADDRESS_CELO,
    sellAmount: USDC_IN.toString(),
    allowanceTarget: SQUID_ROUTER,
    swapAmount: { FROM: new BigNumber(USDC_IN.toString()), TO: COPM_OUT },
    guaranteedBuyAmount: COPM_MIN.toFixed(0),
    swapCall: { from: WALLET, to: SQUID_ROUTER, data: '0xabcdef', value: '0', gas: '700000' },
    preparedTransactions: { type: 'possible', transactions: [] },
    ...over,
  }
}

const mentoQuote = {
  direction: 'usdcToCopm' as const,
  amountIn: USDC_IN,
  amountOut: BigInt(COPM_OUT.toFixed(0)),
  amountInWhole: new BigNumber(100),
  amountOutWhole: new BigNumber(395000),
  copPerUsd: new BigNumber(3950),
  quotedAt: Math.floor(Date.now() / 1000),
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(fetchSwapQuoteForExecution).mockReset()
  jest.mocked(quoteMentoSwap).mockReset()
  clearDepositProbeCache()
  // Mento's price expired: the reference is the app's own token prices.
  jest.mocked(quoteMentoSwap).mockRejectedValue(new MentoOracleUnavailableError())
})

describe('quoteDepositConversionRoute', () => {
  it('takes the backend route with an exact approve on USDC to its router', async () => {
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(backendQuote() as any)
    const quote = await quoteDepositConversionRoute(WALLET, USDC_IN, tokens)

    expect(fetchSwapQuoteForExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: '100000000',
        walletAddress: WALLET,
        feature: 'bridgeramp',
        // The shown loss decides the 5% stop, as on Cambiar.
        shownCostDecides: true,
      })
    )
    // Never a batch: the conversion signs one call after another.
    expect(jest.mocked(fetchSwapQuoteForExecution).mock.calls[0][0].atomicBatch).toBeUndefined()
    expect(quote.route).toBe('backend')
    expect(quote.minOut).toBe(BigInt(COPM_MIN.toFixed(0)))
    const [approve, swap] = quote.calls
    expect(approve.to).toBe(USDC_ADDRESS_CELO)
    const decoded = decodeFunctionData({ abi: erc20Abi, data: approve.data })
    expect(decoded.functionName).toBe('approve')
    expect(decoded.args).toEqual([expect.stringMatching(/^0x/i), USDC_IN])
    expect((decoded.args[0] as string).toLowerCase()).toBe(SQUID_ROUTER)
    expect(swap).toEqual({ to: quote.router, data: '0xabcdef', value: BigInt(0) })
    expect(quote.swapGas).toBe(BigInt(700000))
  })

  it.each([
    ['a Permit2 route from another provider', { permit2: {} }],
    ['a batchCalls route', { batchCalls: [] }],
    ['an output that is not COPm', { buyTokenAddress: USDC_ADDRESS_CELO }],
    ['another input amount', { sellAmount: '99000000' }],
    [
      'a router off the allowlist',
      { allowanceTarget: '0x1111111111111111111111111111111111111111' },
    ],
    [
      'a swap not from the wallet',
      { swapCall: { from: SQUID_ROUTER, to: SQUID_ROUTER, data: '0xab', value: '0', gas: '1' } },
    ],
    ['a minimum of zero', { guaranteedBuyAmount: '0' }],
    [
      'a minimum far under the reference rate',
      { guaranteedBuyAmount: new BigNumber('370000').shiftedBy(18).toFixed(0) },
    ],
  ])('falls back to Mento on %s', async (_label, over) => {
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(backendQuote(over) as any)
    // Mento live: it is both the reference and the fallback.
    jest.mocked(quoteMentoSwap).mockResolvedValue(mentoQuote)
    const quote = await quoteDepositConversionRoute(WALLET, USDC_IN, tokens)
    expect(quote.route).toBe('mento')
  })

  describe('on a wallet without code (Permit2 two-pool route)', () => {
    const permit2 = (
      over: { spender?: string; userAddress?: string; minBuyAmount?: string } = {}
    ) => ({
      typedData: {
        domain: {
          name: 'Permit2',
          chainId: networkConfig.viemChain[Network.Celo].id,
          verifyingContract: PERMIT2,
        },
        types: {},
        primaryType: 'PermitSingle',
        message: {
          details: {
            token: USDC_ADDRESS_CELO,
            amount: USDC_IN.toString(),
            expiration: 1,
            nonce: 0,
          },
          spender: over.spender ?? UNISWAP_UNIVERSAL_ROUTER,
          sigDeadline: '1',
        },
      },
      existingAllowance: { amount: '0', expiration: 0, nonce: 0 },
      buildTxUrl: '/api/swap/build-tx',
      buildTxRequest: {
        route: 'v4_v3',
        userAddress: over.userAddress ?? WALLET,
        sellAmount: USDC_IN.toString(),
        minBuyAmount: over.minBuyAmount ?? COPM_MIN.toFixed(0),
        deadline: '1',
        permitToken: USDC_ADDRESS_CELO,
        permitAmount: USDC_IN.toString(),
        permitExpiration: 1,
        permitNonce: 0,
        permitSigDeadline: '1',
      },
    })
    const permit2Quote = (
      over: { spender?: string; userAddress?: string; minBuyAmount?: string } = {}
    ) =>
      backendQuote({
        provider: 'uniswap-v4',
        allowanceTarget: PERMIT2,
        swapCall: {
          from: WALLET,
          to: UNISWAP_UNIVERSAL_ROUTER,
          data: '0x',
          value: '0',
          gas: '650000',
        },
        permit2: permit2(over),
      })

    it('approves exactly the USDC to Permit2 and leaves the router call to build', async () => {
      jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(permit2Quote() as any)
      const quote = await quoteDepositConversionRoute(WALLET, USDC_IN, tokens)
      expect(quote.route).toBe('backend')
      expect(quote.router.toLowerCase()).toBe(PERMIT2.toLowerCase())
      expect(quote.permit2).toBeDefined()
      expect(quote.minOut).toBe(BigInt(COPM_MIN.toFixed(0)))
      const [approve, swap] = quote.calls
      expect(approve.to).toBe(USDC_ADDRESS_CELO)
      expect(decodeFunctionData({ abi: erc20Abi, data: approve.data }).args).toEqual([
        PERMIT2,
        USDC_IN,
      ])
      expect(swap).toEqual({ to: UNISWAP_UNIVERSAL_ROUTER, data: '0x', value: BigInt(0) })
      expect(quote.swapGas).toBe(BigInt(650000))
    })

    it.each([
      ['a permit for another spender', { spender: '0x1111111111111111111111111111111111111111' }],
      ['a body for another wallet', { userAddress: '0x1111111111111111111111111111111111111111' }],
      ['a body minimum equal to the exact output', { minBuyAmount: COPM_OUT.toFixed(0) }],
    ])('falls back to Mento on %s', async (_label, over) => {
      jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(permit2Quote(over) as any)
      jest.mocked(quoteMentoSwap).mockResolvedValue(mentoQuote)
      const quote = await quoteDepositConversionRoute(WALLET, USDC_IN, tokens)
      expect(quote.route).toBe('mento')
    })
  })

  it('refuses the backend minimum when there is no reference rate at all', async () => {
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(backendQuote() as any)
    const noPrices = {
      ...tokens,
      copmToken: { ...tokens.copmToken, priceUsd: null },
    } as unknown as DepositRouteTokens
    await expect(quoteDepositConversionRoute(WALLET, USDC_IN, noPrices)).rejects.toBeInstanceOf(
      MentoOracleUnavailableError
    )
  })

  it('throws the Mento error when both routes are out, so nothing is signed', async () => {
    jest.mocked(fetchSwapQuoteForExecution).mockRejectedValue(new Error('502'))
    await expect(quoteDepositConversionRoute(WALLET, USDC_IN, tokens)).rejects.toBeInstanceOf(
      MentoOracleUnavailableError
    )
  })

  it.each([
    ['price_too_far', new SwapQuoteGuardError('price_too_far', 'squid')],
    ['price_unverifiable', new SwapQuoteGuardError('price_unverifiable', 'uniswap-v4')],
    // Recargar has no checkbox: a shown loss over 5% is a refusal, not an offer.
    [
      'a shown loss over 5%',
      new SwapLossNeedsAcceptanceError(
        { totalBps: 720, percent: '7.2', side: 'buy', amount: '9600', receive: null },
        'squid'
      ),
    ],
    ['a shown loss over 15%', new SwapLossNeedsAcceptanceError(null, 'squid')],
    [
      "the backend's price_impact_too_high",
      new Error('SWAP_UPSTREAM_TRANSIENT:502:{"reason":"price_impact_too_high"}'),
    ],
  ])('never takes the Mento quote after %s', async (_name, refusal) => {
    jest.mocked(fetchSwapQuoteForExecution).mockRejectedValue(refusal)
    jest.mocked(quoteMentoSwap).mockResolvedValue(mentoQuote)
    await expect(quoteDepositConversionRoute(WALLET, USDC_IN, tokens)).rejects.toBeInstanceOf(
      NoFairCopmPriceError
    )
    expect(quoteMentoSwap).not.toHaveBeenCalled()
  })

  it('keeps the backend route open while the Mento price is expired', async () => {
    jest.mocked(fetchSwapQuoteForExecution).mockResolvedValue(backendQuote() as any)
    await expect(quoteDepositConversionRoute(WALLET, USDC_IN, tokens)).resolves.toMatchObject({
      route: 'backend',
    })
  })
})

describe('probeDepositConversion', () => {
  it('reuses an answer and runs one probe at a time', async () => {
    const pending: Array<() => void> = []
    jest
      .mocked(fetchSwapQuoteForExecution)
      .mockImplementation(
        () => new Promise((resolve) => pending.push(() => resolve(backendQuote() as any)))
      )
    const flush = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve()
    }
    const first = probeDepositConversion(WALLET, USDC_IN, tokens)
    const second = probeDepositConversion(WALLET, BigInt(50_000_000), tokens)
    await flush()
    // The second waits for the first.
    expect(fetchSwapQuoteForExecution).toHaveBeenCalledTimes(1)
    pending[0]()
    await expect(first).resolves.toMatchObject({ state: 'ready' })
    for (let i = 0; i < 5 && pending.length < 2; i++) await flush()
    expect(fetchSwapQuoteForExecution).toHaveBeenCalledTimes(2)
    pending[1]()
    await second
    // Cached: no new quote for the same amount.
    await probeDepositConversion(WALLET, USDC_IN, tokens)
    expect(fetchSwapQuoteForExecution).toHaveBeenCalledTimes(2)
  })

  it('blames the connection only when nothing answered', async () => {
    jest
      .mocked(fetchSwapQuoteForExecution)
      .mockRejectedValue(new TypeError('Network request failed'))
    jest.mocked(quoteMentoSwap).mockRejectedValue(new TypeError('Network request failed'))
    await expect(probeDepositConversion(WALLET, USDC_IN, tokens)).resolves.toEqual({
      state: 'error',
    })
  })

  it('says unavailable when the backend answered without a price and Mento has none', async () => {
    jest.mocked(fetchSwapQuoteForExecution).mockRejectedValue(new Error('{"error":"no_route"}'))
    jest.mocked(quoteMentoSwap).mockRejectedValue(new Error('execution reverted'))
    await expect(probeDepositConversion(WALLET, USDC_IN, tokens)).resolves.toEqual({
      state: 'unavailable',
    })
  })

  it('says unavailable, not error, when no route prices it', async () => {
    jest.mocked(fetchSwapQuoteForExecution).mockRejectedValue(new Error('no route'))
    await expect(probeDepositConversion(WALLET, USDC_IN, tokens)).resolves.toEqual({
      state: 'unavailable',
    })
  })
})
