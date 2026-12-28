import BigNumber from 'bignumber.js'
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
} from 'viem'
import {
  assertCopmSwapTransactions,
  CopmSwapError,
  copmInOfRefusal,
  isAllowedCopmSwapRouter,
  nextCopmIn,
  quoteCopmForExactUsdc,
  quoteCopmToUsdcExactIn,
  usdcReceivedInReceipt,
} from 'src/swap/copmToExactUsdc'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'
import { isLossNeedsAcceptanceError, SwapLossNeedsAcceptanceError } from 'src/swap/quoteGuards'
import { PERMIT2, UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { TokenBalance } from 'src/tokens/slice'
import { Network } from 'src/transactions/types'
import { prepareTransactions } from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'

jest.mock('src/swap/useSwapQuote', () => ({ fetchSwapQuoteForExecution: jest.fn() }))
jest.mock('src/viem/feeCurrencyAtSend', () => ({
  withLiveSpendBalances: jest.fn(async (a: any) => ({
    spendToken: a.spendToken,
    feeCurrencies: a.feeCurrencies,
  })),
}))
jest.mock('src/viem/prepareTransactions', () => ({
  prepareTransactions: jest.fn(async (a: any) => ({
    type: 'possible',
    transactions: a.baseTransactions,
    feeCurrency: a.feeCurrencies[0],
  })),
}))
jest.mock('src/swap/swapQuoteRequest', () => ({
  ...jest.requireActual('src/swap/swapQuoteRequest'),
  canSendAcceptedLoss: () => true,
}))

const fetchQuote = jest.mocked(fetchSwapQuoteForExecution)

const WALLET = '0x8f51dc0791cddddce08052fff939eb7cf0c17856'
const ROUTER = '0xce16f69375520ab01377ce7b88f5ba8c48f8d666'
const OTHER = '0x1111111111111111111111111111111111111111'
const COPM = '0x8a567e2ae79ca692bd748ab832081c45de4041ea'
const USDC = '0xceba9300f2b948710d2653dd7b07f33a8b32118c'

const copmToken = {
  tokenId: `celo-mainnet:${COPM}`,
  address: COPM,
  decimals: 18,
  balance: new BigNumber(1_000_000),
  priceUsd: new BigNumber('0.00025'),
} as unknown as TokenBalance
const usdcToken = {
  tokenId: `celo-mainnet:${USDC}`,
  address: USDC,
  decimals: 6,
  balance: new BigNumber(0),
} as unknown as TokenBalance

function approveTx(spender = ROUTER, amount = BigInt(1)) {
  return {
    from: WALLET,
    to: COPM,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [spender as `0x${string}`, amount],
    }),
  } as any
}
function swapTx(to = ROUTER) {
  return { from: WALLET, to, data: '0xdeadbeef', value: BigInt(0) } as any
}

// A quote that sells `sellAmount` COPm and guarantees `guaranteedPrice` USDC per COPm.
function quote(sellAmount: string, guaranteedPrice: string, overrides: object = {}) {
  return {
    swapType: 'same-chain',
    provider: 'squid',
    allowanceTarget: ROUTER,
    sellAmount,
    guaranteedPrice,
    buyTokenAddress: USDC,
    preparedTransactions: {
      type: 'possible',
      transactions: [approveTx(ROUTER, BigInt(sellAmount)), swapTx()],
      feeCurrency: copmToken,
    },
    ...overrides,
  } as any
}

const args = {
  walletAddress: WALLET,
  usdcOut: BigInt(50_000_000),
  copmToken,
  usdcToken,
  feeCurrencies: [copmToken],
}

beforeEach(() => jest.clearAllMocks())

describe('quoteCopmForExactUsdc', () => {
  it('returns the route whose guaranteed USDC covers the amount', async () => {
    fetchQuote.mockImplementation(async (a: any) => quote(a.amount, '0.00025'))
    const plan = await quoteCopmForExactUsdc(args)
    // 50 USDC at 0.00025 plus the 3% first-guess margin.
    expect(plan.copmIn).toBe(BigInt('206000000000000000000000'))
    expect(plan.minUsdcOut >= args.usdcOut).toBe(true)
    expect(plan.allowanceTarget.toLowerCase()).toBe(ROUTER)
    expect(fetchQuote).toHaveBeenCalledTimes(1)
    expect(fetchQuote.mock.calls[0][0]).toMatchObject({
      fromTokenId: copmToken.tokenId,
      toTokenId: usdcToken.tokenId,
      walletAddress: WALLET,
      slippagePercentage: '1',
    })
  })

  it('sells more COPm when the first quote falls short', async () => {
    fetchQuote
      .mockImplementationOnce(async (a: any) => quote(a.amount, '0.0002'))
      .mockImplementation(async (a: any) => quote(a.amount, '0.0002'))
    const plan = await quoteCopmForExactUsdc(args)
    expect(fetchQuote).toHaveBeenCalledTimes(2)
    expect(plan.copmIn > BigInt('206000000000000000000000')).toBe(true)
    expect(plan.minUsdcOut >= args.usdcOut).toBe(true)
  })

  describe('with a loss that grows with the size', () => {
    // 6% plus 2% per 206,000 COPm sold: the loss the guard measures on each quote.
    const lossBps = (copmIn: string) =>
      new BigNumber(copmIn).shiftedBy(-18).div(206_000).times(200).plus(600)
    const priceAt = (copmIn: string) =>
      new BigNumber('0.00025').times(new BigNumber(1).minus(lossBps(copmIn).div(10_000)))
    const guarded = async (a: any) => {
      const bps = Math.ceil(lossBps(a.amount).toNumber())
      if (bps > 500 && (a.acceptedLossBps === undefined || bps > a.acceptedLossBps + 10)) {
        const receive = new BigNumber(a.amount)
          .shiftedBy(-18)
          .times(priceAt(a.amount))
          .toFixed(2, 1)
        throw new SwapLossNeedsAcceptanceError(
          { totalBps: bps, percent: (bps / 100).toFixed(1), side: 'sell', amount: '1', receive },
          'squid'
        )
      }
      return quote(a.amount, priceAt(a.amount).toFixed())
    }

    it('offers the loss on the Pesos that pay the USDC, not on the first guess', async () => {
      fetchQuote.mockImplementation(guarded)
      const error = await quoteCopmForExactUsdc(args).catch((e) => e)
      expect(isLossNeedsAcceptanceError(error)).toBe(true)
      expect(fetchQuote).toHaveBeenCalledTimes(2)
      const refusedIn = copmInOfRefusal(error)!
      expect(refusedIn > BigInt('206000000000000000000000')).toBe(true)
      expect(new BigNumber(error.offer.receive).gte(50)).toBe(true)
      expect(error.offer.totalBps).toBeGreaterThan(800)
    })

    it('says the Pesos are not enough before offering a loss on all of them', async () => {
      fetchQuote.mockImplementation(guarded)
      const poor = { ...copmToken, balance: new BigNumber(210_000) } as TokenBalance
      const error = await quoteCopmForExactUsdc({ ...args, copmToken: poor }).catch((e) => e)
      expect(error).toBeInstanceOf(CopmSwapError)
      expect(error.code).toBe('insufficient_copm')
    })

    it('signs on that figure once accepted, without asking again', async () => {
      fetchQuote.mockImplementation(guarded)
      const error = await quoteCopmForExactUsdc(args).catch((e) => e)
      const plan = await quoteCopmForExactUsdc({ ...args, acceptedLossBps: error.offer.totalBps })
      expect(plan.copmIn).toBe(copmInOfRefusal(error))
      expect(plan.minUsdcOut >= args.usdcOut).toBe(true)
    })
  })

  it('never asks for more COPm than the wallet holds', async () => {
    fetchQuote.mockImplementation(async (a: any) => quote(a.amount, '0.00001'))
    await expect(quoteCopmForExactUsdc(args)).rejects.toMatchObject({ code: 'insufficient_copm' })
    for (const call of fetchQuote.mock.calls) {
      expect(BigInt((call[0] as any).amount) <= BigInt('1000000000000000000000000')).toBe(true)
    }
  })

  it.each([['batchCalls', { batchCalls: [{ to: ROUTER, data: '0xdeadbeef', value: '0' }] }]])(
    'treats a Uniswap V4 %s quote as no route and returns no calls',
    async (_, extra) => {
      fetchQuote.mockImplementation(async (a: any) =>
        quote(a.amount, '0.00025', {
          provider: 'uniswap-v4',
          allowanceTarget: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
          preparedTransactions: {
            type: 'possible',
            transactions: [
              approveTx('0x000000000022D473030F116dDEE9F6B43aC78BA3', BigInt(a.amount)),
              { from: WALLET, to: '0x8b844f885672f333bc0042cb669255f93a4c1e6b', data: '0x' },
            ],
            feeCurrency: copmToken,
          },
          ...extra,
        })
      )
      await expect(quoteCopmForExactUsdc(args)).rejects.toMatchObject({ code: 'no_route' })
      expect(fetchQuote).toHaveBeenCalledTimes(1)
    }
  )

  it('refuses a swap call with empty calldata', () => {
    expect(() =>
      assertCopmSwapTransactions([{ from: WALLET, to: ROUTER, data: '0x' } as any], {
        walletAddress: WALLET,
        sellTokenAddress: COPM,
        allowanceTarget: ROUTER,
        copmIn: BigInt(1),
      })
    ).toThrow('swap has no calldata')
  })

  it('refuses a route that is not a prebuilt swap into USDC', async () => {
    fetchQuote.mockImplementation(async (a: any) =>
      quote(a.amount, '0.00025', { swapType: 'cross-chain' })
    )
    await expect(quoteCopmForExactUsdc(args)).rejects.toMatchObject({ code: 'invalid_quote' })
    fetchQuote.mockImplementation(async (a: any) =>
      quote(a.amount, '0.00025', { buyTokenAddress: OTHER })
    )
    await expect(quoteCopmForExactUsdc(args)).rejects.toMatchObject({ code: 'invalid_quote' })
  })

  it('refuses a router outside the list for its provider', async () => {
    fetchQuote.mockImplementation(async (a: any) =>
      quote(a.amount, '0.00025', { allowanceTarget: OTHER })
    )
    await expect(quoteCopmForExactUsdc(args)).rejects.toThrow('router not allowed for squid')
    fetchQuote.mockImplementation(async (a: any) =>
      quote(a.amount, '0.00025', { provider: 'uniswap-v3' })
    )
    await expect(quoteCopmForExactUsdc(args)).rejects.toThrow('router not allowed for uniswap-v3')
  })

  it('maps a fee the wallet cannot pay', async () => {
    fetchQuote.mockImplementation(async (a: any) =>
      quote(a.amount, '0.00025', {
        preparedTransactions: { type: 'not-enough-balance-for-gas', feeCurrencies: [] },
      })
    )
    await expect(quoteCopmForExactUsdc(args)).rejects.toMatchObject({ code: 'insufficient_gas' })
  })

  it('fails fast without COPm', async () => {
    await expect(
      quoteCopmForExactUsdc({
        ...args,
        copmToken: { ...copmToken, balance: new BigNumber(0) } as TokenBalance,
      })
    ).rejects.toBeInstanceOf(CopmSwapError)
    expect(fetchQuote).not.toHaveBeenCalled()
  })
})

describe('assertCopmSwapTransactions', () => {
  const expected = {
    walletAddress: WALLET,
    sellTokenAddress: COPM,
    allowanceTarget: ROUTER,
    copmIn: BigInt(10),
  }

  it('accepts approve + swap to the quote router', () => {
    expect(() =>
      assertCopmSwapTransactions([approveTx(ROUTER, BigInt(10)), swapTx()], expected)
    ).not.toThrow()
    expect(() => assertCopmSwapTransactions([swapTx()], expected)).not.toThrow()
  })

  it('rejects a swap to another contract', () => {
    expect(() => assertCopmSwapTransactions([swapTx(OTHER)], expected)).toThrow(
      'swap target is not the quote router'
    )
  })

  it('rejects an approve to another spender or above the COPm sold', () => {
    expect(() =>
      assertCopmSwapTransactions([approveTx(OTHER, BigInt(10)), swapTx()], expected)
    ).toThrow('approve spender is not the quote router')
    expect(() =>
      assertCopmSwapTransactions([approveTx(ROUTER, BigInt(11)), swapTx()], expected)
    ).toThrow('approve above the amount sold')
  })

  it('rejects a swap from another account or carrying CELO', () => {
    expect(() => assertCopmSwapTransactions([{ ...swapTx(), from: OTHER }], expected)).toThrow(
      'swap is not from the wallet'
    )
    expect(() => assertCopmSwapTransactions([{ ...swapTx(), value: BigInt(1) }], expected)).toThrow(
      'swap carries value'
    )
  })
})

describe('isAllowedCopmSwapRouter', () => {
  it('accepts single-call routers from the shared allowlist', () => {
    expect(isAllowedCopmSwapRouter('squid', ROUTER)).toBe(true)
    expect(
      isAllowedCopmSwapRouter('uniswap-v3', '0x5615CDAb10dc425a742d643d949a7F474C01abc4')
    ).toBe(true)
    expect(isAllowedCopmSwapRouter('mento', '0x4861840C2EfB2b98312B0aE34d86fD73E8f9B6f6')).toBe(
      true
    )
  })

  it('refuses Permit2, the V4 router, other providers and unknown routers', () => {
    expect(
      isAllowedCopmSwapRouter('uniswap-v4', '0x000000000022D473030F116dDEE9F6B43aC78BA3')
    ).toBe(false)
    expect(
      isAllowedCopmSwapRouter('uniswap-v4', '0x8b844f885672f333bc0042cb669255f93a4c1e6b')
    ).toBe(false)
    expect(isAllowedCopmSwapRouter('mento', ROUTER)).toBe(false)
    expect(isAllowedCopmSwapRouter('squid', OTHER)).toBe(false)
    expect(isAllowedCopmSwapRouter('0x', ROUTER)).toBe(false)
  })
})

describe('nextCopmIn', () => {
  it('scales towards the needed output and stops at the cap', () => {
    expect(nextCopmIn(BigInt(100), BigInt(50), BigInt(100), BigInt(1000))).toBe(BigInt(204))
    expect(nextCopmIn(BigInt(100), BigInt(50), BigInt(100), BigInt(150))).toBe(BigInt(150))
    expect(nextCopmIn(BigInt(100), BigInt(0), BigInt(100), BigInt(1000))).toBe(BigInt(105))
  })
})

describe('usdcReceivedInReceipt', () => {
  function transfer(token: string, to: string, value: bigint) {
    return {
      address: token,
      topics: encodeEventTopics({
        abi: erc20Abi,
        eventName: 'Transfer',
        args: { from: ROUTER as `0x${string}`, to: to as `0x${string}` },
      }),
      data: encodeAbiParameters([{ type: 'uint256' }], [value]),
    } as any
  }

  it('counts only USDC that reached the wallet', () => {
    const logs = [
      transfer(USDC, WALLET, BigInt(30)),
      transfer(USDC, WALLET, BigInt(20)),
      transfer(USDC, OTHER, BigInt(1000)),
      transfer(COPM, WALLET, BigInt(1000)),
    ]
    expect(usdcReceivedInReceipt({ logs }, USDC, WALLET)).toBe(BigInt(50))
  })
})

describe('quoteCopmToUsdcExactIn', () => {
  const copmIn = BigInt('200000000000000000000000')
  const exactIn = {
    walletAddress: WALLET,
    copmIn,
    copmToken,
    usdcToken,
    feeCurrencies: [copmToken],
  }
  // 200,000 COPm at 0.00025 expected and 0.000245 guaranteed.
  const exactQuote = (overrides: object = {}) =>
    quote(copmIn.toString(), '0.000245', {
      swapAmount: { FROM: new BigNumber(copmIn.toString()), TO: new BigNumber(50_000_000) },
      ...overrides,
    })

  it('prices exactly the COPm typed, with the guaranteed and expected USDC', async () => {
    fetchQuote.mockResolvedValue(exactQuote())
    const plan = await quoteCopmToUsdcExactIn(exactIn)
    expect(fetchQuote).toHaveBeenCalledTimes(1)
    // The shared fetch runs the quote guard, reported under the withdraw; no atomic batch.
    expect(fetchQuote.mock.calls[0][0]).toMatchObject({
      amount: copmIn.toString(),
      feature: 'bridgeramp',
    })
    expect(fetchQuote.mock.calls[0][0]).not.toHaveProperty('atomicBatch')
    expect(plan).toMatchObject({
      provider: 'squid',
      copmIn,
      usdcOut: BigInt(50_000_000),
      minUsdcOut: BigInt(49_000_000),
    })
    expect(plan.transactions).toHaveLength(2)
  })

  it('adds the exact approve when the allowance already covers the swap', async () => {
    // The shared quote leaves the approve out when the old allowance covers it;
    // Retirar keeps its [approve, swap] pair so its sent log stays by index.
    const swap = { ...swapTx(), gas: BigInt(300_000) }
    fetchQuote.mockResolvedValue(
      exactQuote({
        preparedTransactions: { type: 'possible', transactions: [swap], feeCurrency: copmToken },
      })
    )
    const plan = await quoteCopmToUsdcExactIn(exactIn)
    expect(plan.transactions).toHaveLength(2)
    const [approve, routed] = plan.transactions
    expect(approve.to).toBe(COPM)
    expect(decodeFunctionData({ abi: erc20Abi, data: approve.data! }).args).toEqual([
      expect.stringMatching(new RegExp(ROUTER, 'i')),
      copmIn,
    ])
    expect(routed).toMatchObject({ to: ROUTER, data: '0xdeadbeef', gas: BigInt(300_000) })
    expect(jest.mocked(prepareTransactions).mock.calls[0][0]).toMatchObject({
      spendTokenAmount: new BigNumber(copmIn.toString()),
      origin: 'bridge-ramp',
    })
  })

  it('never guarantees more than the route expects', async () => {
    fetchQuote.mockResolvedValue(
      exactQuote({
        swapAmount: { FROM: new BigNumber(copmIn.toString()), TO: new BigNumber(40_000_000) },
      })
    )
    const plan = await quoteCopmToUsdcExactIn(exactIn)
    expect(plan.minUsdcOut).toBe(BigInt(40_000_000))
  })

  it('refuses a quote that sells another amount or leaves the allowlist', async () => {
    fetchQuote.mockResolvedValue(exactQuote({ sellAmount: '1' }))
    await expect(quoteCopmToUsdcExactIn(exactIn)).rejects.toThrow('quote sells another amount')
    fetchQuote.mockResolvedValue(exactQuote({ allowanceTarget: OTHER }))
    await expect(quoteCopmToUsdcExactIn(exactIn)).rejects.toThrow('router not allowed for squid')
    fetchQuote.mockResolvedValue(
      exactQuote({
        preparedTransactions: {
          type: 'possible',
          transactions: [approveTx(ROUTER, copmIn), swapTx(OTHER)],
          feeCurrency: copmToken,
        },
      })
    )
    await expect(quoteCopmToUsdcExactIn(exactIn)).rejects.toMatchObject({ code: 'invalid_quote' })
  })

  it('maps a fee the wallet cannot pay', async () => {
    fetchQuote.mockResolvedValue(
      exactQuote({
        preparedTransactions: { type: 'not-enough-balance-for-gas', feeCurrencies: [] },
      })
    )
    await expect(quoteCopmToUsdcExactIn(exactIn)).rejects.toMatchObject({
      code: 'insufficient_gas',
    })
  })
})

// A wallet without code on the two-pool route (backend PR 398).
function permit2Metadata(
  sellAmount: string,
  minBuyAmount: string,
  over: { spender?: string } = {}
): UniswapV4Permit2Metadata {
  return {
    typedData: {
      domain: {
        name: 'Permit2',
        chainId: networkConfig.viemChain[Network.Celo].id,
        verifyingContract: PERMIT2,
      },
      types: {},
      primaryType: 'PermitSingle',
      message: {
        details: { token: COPM, amount: sellAmount, expiration: 1, nonce: 0 },
        spender: over.spender ?? UNISWAP_UNIVERSAL_ROUTER,
        sigDeadline: '1',
      },
    },
    existingAllowance: { amount: '0', expiration: 0, nonce: 0 },
    buildTxUrl: '/api/swap/build-tx',
    buildTxRequest: {
      route: 'v4_v3',
      sellToken: COPM,
      buyToken: USDC,
      userAddress: WALLET,
      sellAmount,
      minBuyAmount,
      deadline: '1',
      permitToken: COPM,
      permitAmount: sellAmount,
      permitExpiration: 1,
      permitNonce: 0,
      permitSigDeadline: '1',
    },
  }
}

function permit2Quote(
  sellAmount: string,
  guaranteedPrice: string,
  minBuyAmount: string,
  over: { spender?: string; swapAmountTo?: number } = {}
) {
  return quote(sellAmount, guaranteedPrice, {
    provider: 'uniswap-v4',
    allowanceTarget: PERMIT2,
    swapCall: { from: WALLET, to: UNISWAP_UNIVERSAL_ROUTER, data: '0x', value: '0', gas: '650000' },
    swapAmount: {
      FROM: new BigNumber(sellAmount),
      TO: new BigNumber(over.swapAmountTo ?? 60_000_000),
    },
    preparedTransactions: {
      type: 'possible',
      transactions: [approveTx(PERMIT2, BigInt(sellAmount))],
      feeCurrency: copmToken,
    },
    permit2: permit2Metadata(sellAmount, minBuyAmount, over),
  })
}

function expectPermit2Plan(plan: any, copmIn: bigint) {
  expect(plan.permit2).toBeDefined()
  expect(plan.allowanceTarget.toLowerCase()).toBe(PERMIT2.toLowerCase())
  const [approve, swap] = plan.transactions
  expect(approve.to).toBe(COPM)
  expect(decodeFunctionData({ abi: erc20Abi, data: approve.data }).args).toEqual([PERMIT2, copmIn])
  expect(swap).toMatchObject({
    from: WALLET,
    to: UNISWAP_UNIVERSAL_ROUTER,
    data: '0x',
    gas: BigInt(650000),
  })
  expect(jest.mocked(prepareTransactions).mock.calls[0][0]).toMatchObject({
    spendTokenAmount: new BigNumber(copmIn.toString()),
    origin: 'bridge-ramp',
  })
}

describe('a wallet without code on the Permit2 route', () => {
  it('pays with pesos: plans an exact approve to Permit2 and the router call to build', async () => {
    fetchQuote.mockImplementation(async (a: any) => permit2Quote(a.amount, '0.00025', '51500000'))
    const plan = await quoteCopmForExactUsdc(args)
    expect(plan.copmIn).toBe(BigInt('206000000000000000000000'))
    expect(plan.minUsdcOut).toBe(BigInt(51_500_000))
    expectPermit2Plan(plan, plan.copmIn)
  })

  it('never counts on more than the minimum the build-tx body enforces', async () => {
    fetchQuote.mockImplementation(async (a: any) => permit2Quote(a.amount, '0.00025', '51000000'))
    const plan = await quoteCopmForExactUsdc(args)
    expect(plan.minUsdcOut).toBe(BigInt(51_000_000))
  })

  it('withdraws: plans exactly the COPm typed through Permit2', async () => {
    const copmIn = BigInt('200000000000000000000000')
    fetchQuote.mockResolvedValue(permit2Quote(copmIn.toString(), '0.000245', '49000000'))
    const plan = await quoteCopmToUsdcExactIn({
      walletAddress: WALLET,
      copmIn,
      copmToken,
      usdcToken,
      feeCurrencies: [copmToken],
    })
    expect(plan.provider).toBe('uniswap-v4')
    expect(plan.minUsdcOut).toBe(BigInt(49_000_000))
    expectPermit2Plan(plan, copmIn)
  })

  it('refuses a body whose minimum equals the exact output, which reverts on rounding', async () => {
    const copmIn = BigInt('200000000000000000000000')
    fetchQuote.mockResolvedValue(
      permit2Quote(copmIn.toString(), '0.000245', '49000000', { swapAmountTo: 49_000_000 })
    )
    await expect(
      quoteCopmToUsdcExactIn({
        walletAddress: WALLET,
        copmIn,
        copmToken,
        usdcToken,
        feeCurrencies: [copmToken],
      })
    ).rejects.toMatchObject({ code: 'invalid_quote' })
    expect(prepareTransactions).not.toHaveBeenCalled()
  })

  it('pays with pesos only while the body minimum stays under the exact output', async () => {
    fetchQuote.mockImplementation(async (a: any) =>
      permit2Quote(a.amount, '0.00025', '51500000', { swapAmountTo: 51_500_000 })
    )
    await expect(quoteCopmForExactUsdc(args)).rejects.toMatchObject({ code: 'invalid_quote' })
    expect(prepareTransactions).not.toHaveBeenCalled()
  })

  it('refuses a permit for another spender before anything is planned', async () => {
    const copmIn = BigInt('200000000000000000000000')
    fetchQuote.mockResolvedValue(
      permit2Quote(copmIn.toString(), '0.000245', '49000000', { spender: OTHER })
    )
    await expect(
      quoteCopmToUsdcExactIn({
        walletAddress: WALLET,
        copmIn,
        copmToken,
        usdcToken,
        feeCurrencies: [copmToken],
      })
    ).rejects.toMatchObject({ code: 'invalid_quote' })
    expect(prepareTransactions).not.toHaveBeenCalled()
  })
})
