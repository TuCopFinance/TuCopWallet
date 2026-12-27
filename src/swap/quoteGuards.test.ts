import { captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  SwapLossNeedsAcceptanceError,
  SwapQuoteGuardError,
  assertSwapQuoteSafe,
  assertUniswapV4BuildTxSafe,
  guardSwapQuote,
  isLossNeedsAcceptanceError,
  isNoGoodPriceError,
  isPriceRefusal,
  isPriceUnverifiableError,
  noGoodPriceMaxSellAmount,
  normalizeSwapProvider,
  swapPriceCheck,
  swapPriceCost,
} from 'src/swap/quoteGuards'
import {
  MENTO_BIPOOL_MANAGER,
  MENTO_BROKER,
  MENTO_FPMM_FACTORY,
  MENTO_ROUTER,
  MENTO_VIRTUAL_POOL_FACTORY,
  PERMIT2,
  SQUID_ROUTER,
  UNISWAP_UNIVERSAL_ROUTER,
  UNISWAP_V3_SWAP_ROUTER_02,
} from 'src/swap/swapContracts'
import { FetchQuoteResponse } from 'src/swap/types'
import { SWAP_PRICE_LIMITS } from 'src/swap/priceLimits'
import networkConfig from 'src/web3/networkConfig'
import { Address, encodeFunctionData, erc20Abi, parseAbi } from 'viem'

const mockCollector: { value: string | null } = { value: null }

jest.mock('src/sentry/captureBusinessError', () => ({
  captureBusinessError: jest.fn(),
}))

jest.mock('src/swap/swapContracts', () => {
  const mod = { ...jest.requireActual('src/swap/swapContracts') }
  Object.defineProperty(mod, 'SWAP_FEE_COLLECTOR', {
    enumerable: true,
    get: () => mockCollector.value,
  })
  return mod
})
const WALLET = '0x1111111111111111111111111111111111111111'
const OTHER = '0x9999999999999999999999999999999999999999'
const COLLECTOR = '0x2222222222222222222222222222222222222222'
const COPM = '0x8a567e2ae79ca692bd748ab832081c45de4041ea'
const USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e'
const USDM = '0x765de816845861e75a25fca122bb6898b8b1282a'
const SELL = '37000000000000000000000'

const request = { walletAddress: WALLET, sellToken: COPM, buyToken: USDT, sellAmount: SELL }

const v3Abi = parseAbi([
  'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256)',
  'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256)',
  'function sweepToken(address token, uint256 amountMinimum, address recipient) payable',
  'function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable',
])
const brokerAbi = parseAbi([
  'function swapIn(address exchangeProvider, bytes32 exchangeId, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOutMin) returns (uint256)',
])
const mentoRouterAbi = parseAbi([
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (address from, address to, address factory)[] routes, address to, uint256 deadline) returns (uint256[])',
])
const permit2Abi = parseAbi([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
])

function quote(
  overrides: {
    tx?: Partial<FetchQuoteResponse['unvalidatedSwapTransaction']>
    details?: Partial<FetchQuoteResponse['details']>
  } = {}
): FetchQuoteResponse {
  const tx = {
    swapType: 'same-chain',
    chainId: 42220,
    buyAmount: '9900000',
    sellAmount: SELL,
    price: '0.00027',
    guaranteedPrice: '0.00026',
    appFeePercentageIncludedInPrice: '0.5',
    estimatedPriceImpact: '0.1',
    allowanceTarget: SQUID_ROUTER,
    to: SQUID_ROUTER,
    data: '0xabcdef',
    value: '0',
    from: WALLET,
    gas: '500000',
    estimatedGasUse: '300000',
    ...overrides.tx,
  } as FetchQuoteResponse['unvalidatedSwapTransaction']
  return {
    unvalidatedSwapTransaction: tx,
    details: {
      swapProvider: 'squid',
      worstCaseSellAmount: SELL,
      guaranteedBuyAmount: halfPercentUnder(tx.buyAmount),
      ...overrides.details,
    },
  }
}

// The route's minimum, 0.5% under the quote (inside the 1% slippage cap).
function halfPercentUnder(amount: unknown): string | undefined {
  try {
    return ((BigInt(String(amount)) * BigInt(995)) / BigInt(1000)).toString()
  } catch {
    return undefined
  }
}

function reason(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return e instanceof SwapQuoteGuardError ? e.reason : `other: ${String(e)}`
  }
  return undefined
}

const approve = (token: string, spender: string, amount = BigInt(SELL)) => ({
  to: token,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender as Address, amount],
  }),
  value: '0',
})
const transfer = (token: string, to: string, amount: bigint) => ({
  to: token,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [to as Address, amount],
  }),
  value: '0',
})

function v3Path(tokens: string[], fee = 100): `0x${string}` {
  const feeHex = fee.toString(16).padStart(6, '0')
  return `0x${tokens.map((t) => t.slice(2).toLowerCase()).join(feeHex)}`
}

describe('normalizeSwapProvider', () => {
  it.each([
    ['squid', 'squid'],
    ['squid-router', 'squid'],
    ['uniswap_v4', 'uniswap-v4'],
    ['uniswap-v3', 'uniswap-v3'],
    ['mento', 'mento'],
    ['0x', null],
    ['', null],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizeSwapProvider(raw)).toBe(expected)
  })
})

describe('assertSwapQuoteSafe', () => {
  beforeEach(() => {
    mockCollector.value = null
  })

  describe('squid', () => {
    it('accepts a quote that matches the request', () => {
      expect(assertSwapQuoteSafe(quote(), request)).toBe('squid')
    })

    it('accepts the echoed request fields when they match', () => {
      const q = quote({
        details: {
          sellToken: COPM.toUpperCase().replace('0X', '0x'),
          buyToken: USDT,
          userAddress: WALLET,
        },
      })
      expect(assertSwapQuoteSafe(q, request)).toBe('squid')
    })

    it.each([
      ['an unknown provider', quote({ details: { swapProvider: 'evil-dex' } }), 'unknown_provider'],
      ['a target outside the allowlist', quote({ tx: { to: OTHER } }), 'target_not_allowed'],
      [
        'a spender outside the allowlist',
        quote({ tx: { allowanceTarget: OTHER } }),
        'spender_not_allowed',
      ],
      ['another sell token', quote({ details: { sellToken: USDM } }), 'token_mismatch'],
      ['another buy token', quote({ details: { buyToken: USDM } }), 'token_mismatch'],
      ['another user', quote({ details: { userAddress: OTHER } }), 'recipient_mismatch'],
      ['another sender', quote({ tx: { from: OTHER } }), 'recipient_mismatch'],
      [
        'a bigger sell',
        quote({ tx: { sellAmount: '37000000000000000000001' } }),
        'sell_amount_too_high',
      ],
      [
        'a bigger approve',
        quote({ details: { worstCaseSellAmount: '40000000000000000000000' } }),
        'sell_amount_too_high',
      ],
      ['native value on an ERC20 sell', quote({ tx: { value: '1' } }), 'unexpected_value'],
      ['no calldata', quote({ tx: { data: '0x' } }), 'missing_calldata'],
      ['no target', quote({ tx: { to: '' } }), 'target_not_allowed'],
      ['a fee above 1%', quote({ tx: { appFeePercentageIncludedInPrice: '2' } }), 'fee_too_high'],
      [
        'a separate fee call',
        quote({ details: { feeCall: transfer(COPM, COLLECTOR, BigInt(1)) } }),
        'call_not_allowed',
      ],
    ])('refuses %s', (_label, q, expected) => {
      expect(reason(() => assertSwapQuoteSafe(q, request))).toBe(expected)
    })

    it('refuses a fee recipient that is not the collector once it is known', () => {
      mockCollector.value = COLLECTOR
      const q = quote({
        details: { fee: { percentage: '0.5', collection: 'in_swap', recipient: OTHER } },
      })
      expect(reason(() => assertSwapQuoteSafe(q, request))).toBe('fee_recipient_mismatch')
      const ok = quote({
        details: { fee: { percentage: '0.5', collection: 'in_swap', recipient: COLLECTOR } },
      })
      expect(assertSwapQuoteSafe(ok, request)).toBe('squid')
    })

    it('accepts a planning quote with no tx when not executable', () => {
      const q = quote({ tx: { to: '', data: '', allowanceTarget: '', from: '' } })
      expect(assertSwapQuoteSafe(q, { ...request, executable: false })).toBe('squid')
    })

    it('refuses an executable quote with no sell amount anywhere', () => {
      const q = quote({ tx: { sellAmount: '0' }, details: { worstCaseSellAmount: undefined } })
      expect(reason(() => assertSwapQuoteSafe(q, { ...request, sellAmount: undefined }))).toBe(
        'sell_amount_unbounded'
      )
    })

    it('bounds approves by the quoted sell amount on exact-out with no worst case', () => {
      const quoted = '40000000000000000000000'
      const q = (amount: bigint) =>
        quote({
          tx: { sellAmount: quoted, data: '0x' },
          details: {
            worstCaseSellAmount: undefined,
            batchCalls: [approve(COPM, SQUID_ROUTER, amount)],
          },
        })
      const exactOut = { ...request, sellAmount: undefined }
      expect(assertSwapQuoteSafe(q(BigInt(quoted)), exactOut)).toBe('squid')
      expect(reason(() => assertSwapQuoteSafe(q(BigInt(quoted) + BigInt(1)), exactOut))).toBe(
        'sell_amount_too_high'
      )
    })

    it('skips the sell bound on exact-out requests', () => {
      const q = quote({
        tx: { sellAmount: '40000000000000000000000' },
        details: { worstCaseSellAmount: '40000000000000000000000' },
      })
      expect(assertSwapQuoteSafe(q, { ...request, sellAmount: undefined })).toBe('squid')
    })
  })

  describe('uniswap-v4', () => {
    const v4 = (details: Partial<FetchQuoteResponse['details']>) =>
      quote({
        tx: { to: UNISWAP_UNIVERSAL_ROUTER, allowanceTarget: PERMIT2, data: '0x' },
        details: { swapProvider: 'uniswap-v4', ...details },
      })
    const inOneYear = () => Math.floor(Date.now() / 1000) + 365 * 24 * 3600
    const permit2Approve = (spender: string, amount = BigInt(SELL), expiration = inOneYear()) => ({
      to: PERMIT2,
      data: encodeFunctionData({
        abi: permit2Abi,
        functionName: 'approve',
        args: [COPM as Address, spender as Address, amount, expiration],
      }),
      value: '0',
    })
    const urExecute = { to: UNISWAP_UNIVERSAL_ROUTER, data: '0x3593564c', value: '0' }

    it('accepts the delegated batch the backend builds today', () => {
      const q = v4({
        batchCalls: [approve(COPM, PERMIT2), permit2Approve(UNISWAP_UNIVERSAL_ROUTER), urExecute],
      })
      expect(assertSwapQuoteSafe(q, request)).toBe('uniswap-v4')
    })

    it.each([
      ['an approve to another spender', [approve(COPM, OTHER)], 'spender_not_allowed'],
      ['a Permit2 approve to another spender', [permit2Approve(OTHER)], 'spender_not_allowed'],
      [
        'a call to an unknown contract',
        [{ to: OTHER, data: '0x1234', value: '0' }],
        'target_not_allowed',
      ],
      ['a transfer of the sell token', [transfer(COPM, OTHER, BigInt(1))], 'collector_unknown'],
      ['native value in a call', [{ ...urExecute, value: '1' }], 'unexpected_value'],
      [
        'an approve above the sell amount',
        [approve(COPM, PERMIT2, BigInt(SELL) + BigInt(1))],
        'sell_amount_too_high',
      ],
      [
        'an approve on a token that is not the sell token',
        [approve(USDT, PERMIT2)],
        'token_mismatch',
      ],
      [
        'a Permit2 approve above the sell amount',
        [permit2Approve(UNISWAP_UNIVERSAL_ROUTER, BigInt(SELL) + BigInt(1))],
        'sell_amount_too_high',
      ],
      [
        'a Permit2 approve that outlives the cap',
        [permit2Approve(UNISWAP_UNIVERSAL_ROUTER, BigInt(SELL), inOneYear() + 2 * 24 * 3600)],
        'approve_expiration_too_long',
      ],
    ])('refuses %s', (_label, batchCalls, expected) => {
      expect(reason(() => assertSwapQuoteSafe(v4({ batchCalls }), request))).toBe(expected)
    })

    it('accepts Permit2 metadata that builds on our backend', () => {
      const permit2 = { buildTxUrl: '/api/swap/build-tx' } as NonNullable<
        FetchQuoteResponse['details']['permit2']
      >
      expect(assertSwapQuoteSafe(v4({ permit2 }), request)).toBe('uniswap-v4')
      const absolute = {
        buildTxUrl: `${networkConfig.tucopBackendBaseUrl}/api/swap/build-tx`,
      } as typeof permit2
      expect(assertSwapQuoteSafe(v4({ permit2: absolute }), request)).toBe('uniswap-v4')
    })

    it('refuses Permit2 metadata that builds anywhere else', () => {
      const permit2 = { buildTxUrl: 'https://evil.example/build-tx' } as NonNullable<
        FetchQuoteResponse['details']['permit2']
      >
      expect(reason(() => assertSwapQuoteSafe(v4({ permit2 }), request))).toBe('target_not_allowed')
    })

    it('refuses the sentinel tx when no prebuilt route came with it', () => {
      expect(reason(() => assertSwapQuoteSafe(v4({}), request))).toBe('missing_calldata')
    })
  })

  describe('uniswap-v3', () => {
    const v3 = (data: `0x${string}`) =>
      quote({
        tx: { to: UNISWAP_V3_SWAP_ROUTER_02, allowanceTarget: UNISWAP_V3_SWAP_ROUTER_02, data },
        details: { swapProvider: 'uniswap-v3' },
      })
    const single = (recipient: string, amountIn = BigInt(SELL)) =>
      encodeFunctionData({
        abi: v3Abi,
        functionName: 'exactInputSingle',
        args: [
          {
            tokenIn: COPM as Address,
            tokenOut: USDT as Address,
            fee: 100,
            recipient: recipient as Address,
            amountIn,
            amountOutMinimum: BigInt(1),
            sqrtPriceLimitX96: BigInt(0),
          },
        ],
      })
    const multi = (calls: `0x${string}`[]) =>
      encodeFunctionData({
        abi: v3Abi,
        functionName: 'multicall',
        args: [BigInt(1767225600), calls],
      })
    const toRouter = encodeFunctionData({
      abi: v3Abi,
      functionName: 'exactInput',
      args: [
        {
          path: v3Path([COPM, USDT, USDM]),
          recipient: '0x0000000000000000000000000000000000000002',
          amountIn: BigInt(SELL),
          amountOutMinimum: BigInt(1),
        },
      ],
    })
    const sweepWithFee = (recipient: string, feeBips: bigint, feeRecipient: string) =>
      encodeFunctionData({
        abi: v3Abi,
        functionName: 'sweepTokenWithFee',
        args: [USDM as Address, BigInt(1), recipient as Address, feeBips, feeRecipient as Address],
      })

    it('accepts a swap paid to the wallet', () => {
      expect(assertSwapQuoteSafe(v3(single(WALLET)), request)).toBe('uniswap-v3')
    })

    it('accepts the fee sweep to the collector once it is known', () => {
      mockCollector.value = COLLECTOR
      const data = multi([toRouter, sweepWithFee(WALLET, BigInt(50), COLLECTOR)])
      expect(assertSwapQuoteSafe(v3(data), request)).toBe('uniswap-v3')
    })

    it.each([
      ['a swap paid to someone else', () => single(OTHER), 'recipient_mismatch'],
      [
        'a swap selling more than asked',
        () => single(WALLET, BigInt(SELL) + BigInt(1)),
        'sell_amount_too_high',
      ],
      ['output left in the router', () => multi([toRouter]), 'recipient_mismatch'],
      [
        'a sweep while the collector is unknown',
        () => multi([toRouter, sweepWithFee(WALLET, BigInt(50), COLLECTOR)]),
        'collector_unknown',
      ],
      ['calldata the router ABI does not know', () => '0xdeadbeef' as const, 'call_not_allowed'],
    ])('refuses %s', (_label, data, expected) => {
      expect(reason(() => assertSwapQuoteSafe(v3(data()), request))).toBe(expected)
    })

    it.each([
      [
        'a sweep to someone else',
        () => sweepWithFee(OTHER, BigInt(50), COLLECTOR),
        'recipient_mismatch',
      ],
      [
        'a fee above the quoted one',
        () => sweepWithFee(WALLET, BigInt(51), COLLECTOR),
        'fee_too_high',
      ],
      [
        'a fee to someone else',
        () => sweepWithFee(WALLET, BigInt(50), OTHER),
        'fee_recipient_mismatch',
      ],
    ])('with a known collector, refuses %s', (_label, sweep, expected) => {
      mockCollector.value = COLLECTOR
      expect(reason(() => assertSwapQuoteSafe(v3(multi([toRouter, sweep()])), request))).toBe(
        expected
      )
    })

    it('accepts a plain sweep back to the wallet', () => {
      const sweep = encodeFunctionData({
        abi: v3Abi,
        functionName: 'sweepToken',
        args: [USDM as Address, BigInt(1), WALLET as Address],
      })
      expect(assertSwapQuoteSafe(v3(multi([toRouter, sweep])), request)).toBe('uniswap-v3')
    })
  })

  describe('mento', () => {
    const swapIn = (exchangeProvider: string, amountIn = BigInt(SELL)) =>
      encodeFunctionData({
        abi: brokerAbi,
        functionName: 'swapIn',
        args: [
          exchangeProvider as Address,
          '0x1c9378bd0973ff313a599d3effc654ba759f8ccca655ab6d6ce5bd39a212943b',
          COPM as Address,
          USDM as Address,
          amountIn,
          BigInt(1),
        ],
      })
    const mento = (overrides: Parameters<typeof quote>[0] = {}) =>
      quote({
        ...overrides,
        tx: {
          to: MENTO_BROKER,
          allowanceTarget: MENTO_BROKER,
          data: swapIn(MENTO_BIPOOL_MANAGER),
          appFeePercentageIncludedInPrice: '0',
          ...overrides.tx,
        },
        details: { swapProvider: 'mento', ...overrides.details },
      })

    it('accepts a Broker swap of the requested amount', () => {
      expect(assertSwapQuoteSafe(mento(), { ...request, buyToken: USDM })).toBe('mento')
    })

    it('refuses a Broker swap through another exchange provider', () => {
      const q = mento({ tx: { data: swapIn(OTHER) } })
      expect(reason(() => assertSwapQuoteSafe(q, { ...request, buyToken: USDM }))).toBe(
        'target_not_allowed'
      )
    })

    it('refuses a Broker swap of more than asked', () => {
      const q = mento({ tx: { data: swapIn(MENTO_BIPOOL_MANAGER, BigInt(SELL) + BigInt(1)) } })
      expect(reason(() => assertSwapQuoteSafe(q, { ...request, buyToken: USDM }))).toBe(
        'sell_amount_too_high'
      )
    })

    describe('Router', () => {
      type Hop = { from: Address; to: Address; factory: Address }
      const hops: Hop[] = [
        { from: COPM as Address, to: USDM as Address, factory: MENTO_VIRTUAL_POOL_FACTORY },
        { from: USDM as Address, to: USDT as Address, factory: MENTO_FPMM_FACTORY },
      ]
      const routerSwap = ({
        amountIn = BigInt(SELL),
        minOut = BigInt(9_800_000),
        routes = hops,
        to = WALLET,
      }: { amountIn?: bigint; minOut?: bigint; routes?: Hop[]; to?: string } = {}) =>
        encodeFunctionData({
          abi: mentoRouterAbi,
          functionName: 'swapExactTokensForTokens',
          args: [amountIn, minOut, routes, to as Address, BigInt(1_800_000_000)],
        })
      const router = (data: `0x${string}`, details: Partial<FetchQuoteResponse['details']> = {}) =>
        mento({ tx: { to: MENTO_ROUTER, allowanceTarget: MENTO_ROUTER, data }, details })

      it('accepts a two-hop swap paid to the wallet', () => {
        expect(assertSwapQuoteSafe(router(routerSwap()), request)).toBe('mento')
      })

      it.each([
        ['paid to another address', { to: OTHER }, 'recipient_mismatch'],
        ['ending in another token', { routes: [hops[0]] }, 'token_mismatch'],
        [
          'starting from another token',
          { routes: [{ ...hops[0], from: USDT as Address }, hops[1]] },
          'token_mismatch',
        ],
        [
          'through an unknown pool factory',
          { routes: [hops[0], { ...hops[1], factory: OTHER as Address }] },
          'target_not_allowed',
        ],
        ['selling more than asked', { amountIn: BigInt(SELL) + BigInt(1) }, 'sell_amount_too_high'],
        ['with no minimum out', { minOut: BigInt(0) }, 'call_not_allowed'],
      ])('refuses a swap %s', (_label, args, expected) => {
        expect(reason(() => assertSwapQuoteSafe(router(routerSwap(args)), request))).toBe(expected)
      })

      describe('fee call', () => {
        const fee = (BigInt(SELL) * BigInt(5)) / BigInt(1000)
        const swapIn = BigInt(SELL) - fee
        const feeTransfer = transfer(COPM, COLLECTOR, fee)
        const charged = (feeCall: ReturnType<typeof transfer>, provider = 'mento') =>
          quote({
            tx: {
              to: MENTO_ROUTER,
              allowanceTarget: MENTO_ROUTER,
              data: routerSwap({ amountIn: swapIn }),
              appFeePercentageIncludedInPrice: '0.5',
            },
            details: {
              swapProvider: provider as FetchQuoteResponse['details']['swapProvider'],
              fee: { percentage: '0.5', collection: 'separate_call', recipient: COLLECTOR },
              feeCall,
              batchCalls: [
                feeTransfer,
                approve(COPM, MENTO_ROUTER, swapIn),
                { to: MENTO_ROUTER, data: routerSwap({ amountIn: swapIn }), value: '0' },
              ],
            },
          })

        beforeEach(() => {
          mockCollector.value = COLLECTOR
        })

        it('accepts the fee transfer when it is the first call of the batch', () => {
          expect(assertSwapQuoteSafe(charged(feeTransfer), request)).toBe('mento')
        })

        it('refuses a fee call that differs from the first batch call', () => {
          expect(
            reason(() =>
              assertSwapQuoteSafe(charged(transfer(COPM, COLLECTOR, fee - BigInt(1))), request)
            )
          ).toBe('call_not_allowed')
        })

        it('refuses a fee call from another provider', () => {
          expect(reason(() => assertSwapQuoteSafe(charged(feeTransfer, 'squid'), request))).toBe(
            'call_not_allowed'
          )
        })

        it('refuses a fee call collected any other way', () => {
          const q = charged(feeTransfer)
          q.details.fee = { percentage: '0.5', collection: 'in_swap', recipient: COLLECTOR }
          expect(reason(() => assertSwapQuoteSafe(q, request))).toBe('call_not_allowed')
        })
      })
    })

    it('checks the fee transfer inside a two-step batch', () => {
      mockCollector.value = COLLECTOR
      const fee = (BigInt(SELL) * BigInt(5)) / BigInt(1000)
      const batch = (feeTransfer: ReturnType<typeof transfer>) =>
        mento({
          tx: { data: '0x', appFeePercentageIncludedInPrice: '0.5' },
          details: {
            batchCalls: [
              approve(COPM, MENTO_BROKER),
              { to: MENTO_BROKER, data: swapIn(MENTO_BIPOOL_MANAGER), value: '0' },
              feeTransfer,
            ],
          },
        })
      expect(assertSwapQuoteSafe(batch(transfer(COPM, COLLECTOR, fee)), request)).toBe('mento')
      expect(
        reason(() =>
          assertSwapQuoteSafe(batch(transfer(COPM, COLLECTOR, fee + BigInt(1))), request)
        )
      ).toBe('fee_too_high')
      expect(reason(() => assertSwapQuoteSafe(batch(transfer(COPM, OTHER, fee)), request))).toBe(
        'fee_recipient_mismatch'
      )
      expect(
        reason(() => assertSwapQuoteSafe(batch(transfer(USDM, COLLECTOR, BigInt(1))), request))
      ).toBe('token_mismatch')
    })
  })
})

describe('price check', () => {
  const copm = { tokenId: networkConfig.copmTokenId, priceUsd: null, decimals: 18 }
  const usdt = { tokenId: networkConfig.usdtTokenId, priceUsd: '1', decimals: 6 }
  const usdm = { tokenId: networkConfig.usdmTokenId, priceUsd: '1', decimals: 18 }
  // SELL is 37,000 units of an 18-decimal token listed at 1/3,700 dollar (US$10).
  // Not COPm: COPm is never priced from the list.
  const pricedCopm = { tokenId: 'celo-mainnet:0xpriced', priceUsd: `${1 / 3700}`, decimals: 18 }
  const priced = (buy = usdt, buyToken = USDT) => ({
    ...request,
    buyToken,
    priceCheck: swapPriceCheck(pricedCopm, buy),
  })
  const usdtFor = (lossPercent: number) => `${Math.round((100 - lossPercent) * 100_000)}`
  const usdmFor = (lossPercent: number) =>
    `${Math.round((100 - lossPercent) * 1000)}${'0'.repeat(14)}`

  const urExecute = { to: UNISWAP_UNIVERSAL_ROUTER, data: '0x3593564c', value: '0' }
  const permit2Approve = {
    to: PERMIT2,
    data: encodeFunctionData({
      abi: permit2Abi,
      functionName: 'approve',
      args: [
        COPM as Address,
        UNISWAP_UNIVERSAL_ROUTER as Address,
        BigInt(SELL),
        Math.floor(Date.now() / 1000) + 3600,
      ],
    }),
    value: '0',
  }
  const v3Swap = encodeFunctionData({
    abi: v3Abi,
    functionName: 'exactInputSingle',
    args: [
      {
        tokenIn: COPM as Address,
        tokenOut: USDT as Address,
        fee: 100,
        recipient: WALLET as Address,
        amountIn: BigInt(SELL),
        amountOutMinimum: BigInt(1),
        sqrtPriceLimitX96: BigInt(0),
      },
    ],
  })
  const brokerSwap = encodeFunctionData({
    abi: brokerAbi,
    functionName: 'swapIn',
    args: [
      MENTO_BIPOOL_MANAGER as Address,
      '0x1c9378bd0973ff313a599d3effc654ba759f8ccca655ab6d6ce5bd39a212943b',
      COPM as Address,
      USDM as Address,
      BigInt(SELL),
      BigInt(1),
    ],
  })
  const providers: [string, (loss: number) => FetchQuoteResponse, ReturnType<typeof priced>][] = [
    ['squid', (loss) => quote({ tx: { buyAmount: usdtFor(loss) } }), priced()],
    [
      'uniswap-v4',
      (loss) =>
        quote({
          tx: {
            to: UNISWAP_UNIVERSAL_ROUTER,
            allowanceTarget: PERMIT2,
            data: '0x',
            buyAmount: usdtFor(loss),
          },
          details: {
            swapProvider: 'uniswap-v4',
            batchCalls: [approve(COPM, PERMIT2), permit2Approve, urExecute],
          },
        }),
      priced(),
    ],
    [
      'uniswap-v3',
      (loss) =>
        quote({
          tx: {
            to: UNISWAP_V3_SWAP_ROUTER_02,
            allowanceTarget: UNISWAP_V3_SWAP_ROUTER_02,
            data: v3Swap,
            buyAmount: usdtFor(loss),
          },
          details: { swapProvider: 'uniswap-v3' },
        }),
      priced(),
    ],
    [
      'mento',
      (loss) =>
        quote({
          tx: {
            to: MENTO_BROKER,
            allowanceTarget: MENTO_BROKER,
            data: brokerSwap,
            appFeePercentageIncludedInPrice: '0',
            buyAmount: usdmFor(loss),
          },
          details: { swapProvider: 'mento' },
        }),
      priced(usdm, USDM),
    ],
  ]

  describe.each(providers)('%s', (provider, build, req) => {
    it('accepts a quote that loses 4.4% of the value', () => {
      expect(assertSwapQuoteSafe(build(4.4), req)).toBe(provider)
    })

    it.each([6, 23])('refuses a quote that loses %s%% of the value', (loss) => {
      expect(reason(() => assertSwapQuoteSafe(build(loss), req))).toBe('price_too_far')
    })
  })

  it('leaves the quote fee out of the 5%, measured on the minimum', () => {
    // The Squid fixture fee is 0.5% and its minimum is 0.5% under the quote:
    // 4.9% on the quote costs 4.88% after the fee, 5.1% costs 5.07%.
    expect(
      reason(() => assertSwapQuoteSafe(quote({ tx: { buyAmount: usdtFor(4.9) } }), priced()))
    ).toBe(undefined)
    expect(
      reason(() => assertSwapQuoteSafe(quote({ tx: { buyAmount: usdtFor(5.1) } }), priced()))
    ).toBe('price_too_far')
  })

  describe('the cost on the guaranteed minimum', () => {
    const unpriced = { ...request, priceCheck: swapPriceCheck(copm, usdt) }
    const onMinimum = (buy: string, extra: Partial<FetchQuoteResponse['details']> = {}) => ({
      guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
      ...extra,
    })

    it('refuses a priced loss under the limit whose minimum costs over 5%', () => {
      // 5,2% on the quote passes the 5,5% limit; on the 99% minimum it costs 5,65%.
      const buy = usdtFor(5.2)
      const q = quote({ tx: { buyAmount: buy }, details: onMinimum(buy) })
      expect(reason(() => assertSwapQuoteSafe(q, priced()))).toBe('price_too_far')
    })

    it('refuses an impact under 5% whose minimum costs over 5%', () => {
      const buy = usdtFor(0)
      const q = (impact: string) =>
        quote({ tx: { buyAmount: buy, estimatedPriceImpact: impact }, details: onMinimum(buy) })
      // 0,99 x 0,955 keeps 94,5%: 5,5% lost.
      expect(reason(() => assertSwapQuoteSafe(q('4.5'), unpriced))).toBe('price_too_far')
      expect(reason(() => assertSwapQuoteSafe(q('3.9'), unpriced))).toBe(undefined)
    })

    it('stops on the backend total as sent, our fee in it', () => {
      const buy = usdtFor(0)
      const q = (bps: number) =>
        quote({
          tx: { buyAmount: buy },
          details: {
            guaranteedBuyAmount: buy,
            price_impact: { total_loss_bps: bps, reference: 'none' },
          },
        })
      // 5,2% less the 0,5% fee would show 4,7%, but the whole loss is over 5%.
      expect(reason(() => assertSwapQuoteSafe(q(520), priced()))).toBe('price_too_far')
      expect(reason(() => assertSwapQuoteSafe(q(500), priced()))).toBe(undefined)
    })

    it('gives a multi-coin leg the same loss in the preview and at signing', () => {
      // A 1,4% route minimum: inside the 1,5% multi-coin cap, over the 1% default.
      const buy = usdtFor(0)
      const q = quote({
        tx: { buyAmount: buy },
        details: { guaranteedBuyAmount: `${Math.round(Number(buy) * 0.986)}` },
      })
      const leg = {
        ...priced(),
        shownCostDecides: true,
        maxSlippagePercent: SWAP_PRICE_LIMITS.maxMultiLegSlippagePercent,
      }
      const preview = { ...leg, executable: false }
      expect(reason(() => assertSwapQuoteSafe(q, preview))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(q, leg))).toBe(undefined)
      expect(swapPriceCost(q, preview)?.percent).toBe(swapPriceCost(q, leg)?.percent)
      // Without the multi-coin cap the preview refuses what signing accepts.
      const { maxSlippagePercent: _cap, ...noCap } = preview
      expect(reason(() => assertSwapQuoteSafe(q, noCap))).toBe('slippage_too_wide')
    })

    it('stops a multi-coin preview on the loss it shows, like its signing quote', () => {
      const buy = usdtFor(6)
      const q = quote({ tx: { buyAmount: buy }, details: onMinimum(buy) })
      const preview = { ...priced(), executable: false, shownCostDecides: true }
      expect(reason(() => assertSwapQuoteSafe(q, preview))).toBe('price_too_far')
      // A plain preview (no loss row deciding) still only checks the route.
      expect(reason(() => assertSwapQuoteSafe(q, { ...priced(), executable: false }))).toBe(
        undefined
      )
    })

    it('stops at a cost of 5,0% and refuses 5,1%', () => {
      // 95 of 96 guaranteed, times the impact: 4% keeps 95% (5,0%), 4,1% keeps 94,9% (5,1%).
      const q = (impact: string) =>
        quote({
          tx: { buyAmount: '96000000', estimatedPriceImpact: impact },
          details: { guaranteedBuyAmount: '95000000' },
        })
      expect(reason(() => assertSwapQuoteSafe(q('4'), unpriced))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(q('4.1'), unpriced))).toBe('price_too_far')
    })

    it('shows cost_bps when the backend has no total, and stops on it with no offer', () => {
      const buy = usdtFor(0)
      const q = (bps: number | null, ref: string | null) =>
        quote({
          tx: { buyAmount: buy },
          details: {
            guaranteedBuyAmount: buy,
            price_impact: {
              total_loss_bps: null,
              reference: null,
              cost_bps: bps,
              cost_reference: ref,
            },
          },
        })
      const shown = { ...priced(), shownCostDecides: true }
      expect(swapPriceCost(q(300, 'mento'), shown)).toMatchObject({
        measured: true,
        percent: '3.0',
      })
      // Against Squid itself, or missing: the wallet's own lower bound, never a 0.
      expect(swapPriceCost(q(0, 'squid'), shown)?.measured).toBe(false)
      expect(swapPriceCost(q(null, null), shown)?.measured).toBe(false)
      expect(reason(() => assertSwapQuoteSafe(q(300, 'mento'), shown))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(q(530, 'mento'), shown))).toBe('price_too_far')
      expect(reason(() => assertSwapQuoteSafe(q(1520, 'mento'), shown))).toBe('price_too_far')
      // Legs that keep the backend's stop still stop on the price.
      expect(reason(() => assertSwapQuoteSafe(q(600, 'mento'), priced()))).toBe('price_too_far')
    })

    it('never shows cost_bps under the route impact when Pesos have no price', () => {
      // 4,8% impact on the 99% minimum keeps 94,248%: 5,752% lost. cost_bps
      // 200 alone would show 2,5% without the fee.
      const buy = usdtFor(0)
      const q = quote({
        tx: { buyAmount: buy, estimatedPriceImpact: '4.8' },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: {
            total_loss_bps: null,
            reference: null,
            cost_bps: 200,
            cost_reference: 'market',
          },
        },
      })
      expect(swapPriceCost(q, unpriced)).toMatchObject({ measured: true, limitPercent: '5.8' })
      expect(reason(() => assertSwapQuoteSafe(q, unpriced))).toBe('price_too_far')
      expect(reason(() => assertSwapQuoteSafe(q, { ...unpriced, shownCostDecides: true }))).toBe(
        'price_too_far'
      )
    })

    it('shows and decides on the higher of the total and cost_bps', () => {
      const buy = usdtFor(0)
      const q = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: buy,
          price_impact: {
            total_loss_bps: 300,
            reference: 'oracle',
            cost_bps: 450,
            cost_reference: 'market',
          },
        },
      })
      expect(swapPriceCost(q, priced())).toMatchObject({ measured: true, percent: '4.5' })
    })

    it('refuses a measured total over 5% on the minimum (total includes fee)', () => {
      const buy = usdtFor(0)
      const q = (bps: number) =>
        quote({
          tx: { buyAmount: buy },
          details: onMinimum(buy, { price_impact: { total_loss_bps: bps, reference: 'oracle' } }),
        })
      // 5,2% x the minimum is 6,15%, 5,65% less the fee; 4,2% gives 4,66%.
      expect(reason(() => assertSwapQuoteSafe(q(520), priced()))).toBe('price_too_far')
      expect(reason(() => assertSwapQuoteSafe(q(420), priced()))).toBe(undefined)
    })
  })

  describe('an accepted loss', () => {
    const buy = usdtFor(0)
    const q = (impact: Record<string, unknown> | null) =>
      quote({
        tx: { buyAmount: buy },
        details: { guaranteedBuyAmount: buy, price_impact: impact as any },
      })
    const accepting = (bps: number) => ({ ...priced(), acceptedLossBps: bps })

    it('signs a measured total up to the loss accepted', () => {
      const measured = q({ total_loss_bps: 880, reference: 'oracle' })
      expect(reason(() => assertSwapQuoteSafe(measured, accepting(900)))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(measured, priced()))).toBe('price_too_far')
    })

    it('refuses a total over the loss accepted', () => {
      const worse = q({ total_loss_bps: 950, reference: 'oracle' })
      expect(reason(() => assertSwapQuoteSafe(worse, accepting(900)))).toBe('price_too_far')
    })

    it('never signs past 15%, whatever was accepted', () => {
      const huge = q({ total_loss_bps: 1510, reference: 'oracle' })
      expect(reason(() => assertSwapQuoteSafe(huge, accepting(2000)))).toBe('price_too_far')
      const atStop = q({ total_loss_bps: 1500, reference: 'oracle' })
      expect(reason(() => assertSwapQuoteSafe(atStop, accepting(1500)))).toBe(undefined)
    })

    it('passes a total that moves but stays under 5%, with the row inside the rounding', () => {
      // Accepted at a 6,0% row; the re-quote total is 4,9% (row 5,9%), still under 5%.
      const moved = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: { total_loss_bps: 490, reference: 'oracle' },
        },
      })
      expect(swapPriceCost(moved, priced())?.percent).toBe('5.9')
      expect(reason(() => assertSwapQuoteSafe(moved, accepting(600)))).toBe(undefined)
    })

    it('refuses a row more than the rounding over the row accepted', () => {
      const wide = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: { total_loss_bps: 880, reference: 'oracle' },
        },
      })
      // 1 - 0.912 x 0.99 = 9.71%, shown 9.8.
      expect(swapPriceCost(wide, priced())?.percent).toBe('9.8')
      expect(reason(() => assertSwapQuoteSafe(wide, accepting(960)))).toBe('price_too_far')
      expect(reason(() => assertSwapQuoteSafe(wide, accepting(970)))).toBe(undefined)
      // A worse row asks again with its own figure.
      let thrown: unknown
      try {
        assertSwapQuoteSafe(wide, accepting(960))
      } catch (error) {
        thrown = error
      }
      expect((thrown as SwapLossNeedsAcceptanceError).offer).toMatchObject({
        totalBps: 980,
        percent: '9.8',
      })
    })

    it('refuses with no offer when the worse row passes 15%', () => {
      const over = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: { total_loss_bps: 1450, reference: 'oracle' },
        },
      })
      let thrown: unknown
      try {
        assertSwapQuoteSafe(over, accepting(1400))
      } catch (error) {
        thrown = error
      }
      expect(isLossNeedsAcceptanceError(thrown)).toBe(true)
      expect((thrown as SwapLossNeedsAcceptanceError).offer).toBeNull()
    })

    it('refuses an accepted loss the backend did not measure', () => {
      expect(reason(() => assertSwapQuoteSafe(q(null), accepting(900)))).toBe('price_unverifiable')
      expect(
        reason(() =>
          assertSwapQuoteSafe(q({ total_loss_bps: null, reference: null }), accepting(900))
        )
      ).toBe('price_unverifiable')
      expect(
        reason(() =>
          assertSwapQuoteSafe(q({ total_loss_bps: 700, reference: 'none' }), accepting(900))
        )
      ).toBe('price_unverifiable')
    })

    it('the shown figure decides: a measured 4,8% with 1% slippage needs the loss accepted', () => {
      const served = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: { total_loss_bps: 480, reference: 'oracle' },
        },
      })
      // The row shows the minimum: 1 - 0.952 x 0.99 = 5.75%, so 5.8.
      expect(swapPriceCost(served, priced())?.percent).toBe('5.8')
      let thrown: unknown
      try {
        assertSwapQuoteSafe(served, { ...priced(), shownCostDecides: true })
      } catch (error) {
        thrown = error
      }
      expect(isLossNeedsAcceptanceError(thrown)).toBe(true)
      expect((thrown as SwapLossNeedsAcceptanceError).offer).toMatchObject({
        totalBps: 580,
        percent: '5.8',
      })
      expect(isNoGoodPriceError(thrown)).toBe(true)
      // Accepted, the same quote signs.
      expect(reason(() => assertSwapQuoteSafe(served, accepting(580)))).toBe(undefined)
      const over = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: { total_loss_bps: 501, reference: 'oracle' },
        },
      })
      expect(reason(() => assertSwapQuoteSafe(over, priced()))).toBe('price_too_far')
    })

    it('keeps the stop on the backend total where no checkbox can show (multi-coin legs)', () => {
      // 4,5% total at 1,5% slippage: row 6,0%, served as today on both preview and execution.
      const leg = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.985)}`,
          price_impact: { total_loss_bps: 450, reference: 'oracle' },
        },
      })
      const legRequest = { ...priced(), maxSlippagePercent: 1.5 }
      expect(reason(() => assertSwapQuoteSafe(leg, legRequest))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(leg, { ...legRequest, priceCheck: undefined }))).toBe(
        undefined
      )
      expect(
        reason(() => assertSwapQuoteSafe(leg, { ...legRequest, shownCostDecides: true }))
      ).toBe('price_too_far')
    })

    it('serves a measured quote whose row stays at 5%', () => {
      const served = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: { total_loss_bps: 400, reference: 'oracle' },
        },
      })
      expect(swapPriceCost(served, priced())?.percent).toBe('5.0')
      expect(reason(() => assertSwapQuoteSafe(served, priced()))).toBe(undefined)
    })

    it('never signs a shown cost over 15%, even within the slippage gap', () => {
      const near = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.99)}`,
          price_impact: { total_loss_bps: 1450, reference: 'oracle' },
        },
      })
      // 1 - 0.855 x 0.99 = 15.36%: the total fits 15%, the row does not.
      expect(reason(() => assertSwapQuoteSafe(near, accepting(1500)))).toBe('price_too_far')
    })

    it('keeps the slippage checks with a loss accepted', () => {
      const wide = quote({
        tx: { buyAmount: buy },
        details: {
          guaranteedBuyAmount: `${Math.round(Number(buy) * 0.9)}`,
          price_impact: { total_loss_bps: 700, reference: 'oracle' },
        },
      })
      expect(reason(() => assertSwapQuoteSafe(wide, accepting(900)))).toBe('slippage_too_wide')
    })
  })

  describe('between two dollar tokens', () => {
    const dollars = {
      walletAddress: WALLET,
      sellToken: USDT,
      buyToken: USDM,
      sellAmount: '10000000',
      priceCheck: swapPriceCheck(usdt, usdm),
    }
    const swap = (usdmOut: string) =>
      quote({
        tx: { sellAmount: '10000000', buyAmount: usdmOut },
        details: { worstCaseSellAmount: '10000000' },
      })

    it('accepts 1.2% off with the 0.5% fee', () => {
      expect(reason(() => assertSwapQuoteSafe(swap(usdmFor(1.2)), dollars))).toBe(undefined)
    })

    it('refuses 2% off', () => {
      expect(reason(() => assertSwapQuoteSafe(swap(usdmFor(2)), dollars))).toBe('price_too_far')
    })
  })

  describe('slippage', () => {
    it('refuses a guaranteed amount more than 1% under the quote', () => {
      const q = (guaranteed: number) =>
        quote({
          tx: { buyAmount: usdtFor(0) },
          details: { guaranteedBuyAmount: usdtFor(guaranteed) },
        })
      expect(reason(() => assertSwapQuoteSafe(q(0.9), priced()))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(q(1.5), priced()))).toBe('slippage_too_wide')
    })

    it('lets a 1% request through with a rounding gap of 0.05%', () => {
      const q = (guaranteed: number) =>
        quote({
          tx: { buyAmount: usdtFor(0) },
          details: { guaranteedBuyAmount: usdtFor(guaranteed) },
        })
      expect(reason(() => assertSwapQuoteSafe(q(1.04), priced()))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(q(1.06), priced()))).toBe('slippage_too_wide')
    })

    it('takes 1.5% only when the request asks for it (multi-coin Dolares swap)', () => {
      const q = (guaranteed: number) =>
        quote({
          tx: { buyAmount: usdtFor(0) },
          details: { guaranteedBuyAmount: usdtFor(guaranteed) },
        })
      const multi = { ...priced(), maxSlippagePercent: 1.5 }
      expect(reason(() => assertSwapQuoteSafe(q(1.5), multi))).toBe(undefined)
      expect(reason(() => assertSwapQuoteSafe(q(1.6), multi))).toBe('slippage_too_wide')
      expect(reason(() => assertSwapQuoteSafe(q(1.5), priced()))).toBe('slippage_too_wide')
    })

    it('allows one smallest unit of rounding on a small 6-decimal amount', () => {
      const unpriced = { ...request, priceCheck: swapPriceCheck(copm, usdt) }
      const q = (guaranteed: string) =>
        quote({ tx: { buyAmount: '368' }, details: { guaranteedBuyAmount: guaranteed } })
      // 364 of 368 is 1.09%; less one unit of rounding it is 0.82%.
      expect(reason(() => assertSwapQuoteSafe(q('364'), unpriced))).toBe(undefined)
      // 360 of 368 is still 1.9% after the unit: a real low minimum.
      expect(reason(() => assertSwapQuoteSafe(q('360'), unpriced))).toBe('slippage_too_wide')
    })

    it('refuses an exact-out quote that may sell more than 1% over the quote', () => {
      const q = (worst: string) =>
        quote({ tx: { buyAmount: usdtFor(0) }, details: { worstCaseSellAmount: worst } })
      const exactOut = { ...priced(), sellAmount: undefined }
      expect(reason(() => assertSwapQuoteSafe(q('37300000000000000000000'), exactOut))).toBe(
        undefined
      )
      expect(reason(() => assertSwapQuoteSafe(q('37800000000000000000000'), exactOut))).toBe(
        'slippage_too_wide'
      )
    })
  })

  describe('without both prices', () => {
    const noPrice = { ...request, priceCheck: swapPriceCheck(copm, usdt) }

    it.each([
      ['4.4', undefined],
      ['-0.3', undefined],
      ['5.1', 'price_too_far'],
      [null, 'price_unverifiable'],
      ['not a number', 'price_unverifiable'],
    ])('uses the quote price impact %s', (impact, expected) => {
      const q = quote({ tx: { estimatedPriceImpact: impact } })
      expect(reason(() => assertSwapQuoteSafe(q, noPrice))).toBe(expected)
    })

    it('checks nothing on a planning quote', () => {
      const q = quote({ tx: { estimatedPriceImpact: null } })
      expect(reason(() => assertSwapQuoteSafe(q, { ...noPrice, executable: false }))).toBe(
        undefined
      )
    })
  })

  describe('swapPriceCheck', () => {
    const xaut0 = { tokenId: networkConfig.xaut0TokenId, priceUsd: null, decimals: 6 }
    const ref = { goldPriceUsd: null, goldPriceFetchedAt: null }

    it('keeps listed prices and gives COPm none', () => {
      const check = swapPriceCheck(copm, usdt, ref)
      expect(check.sellPriceUsd).toBeNull()
      expect(check.buyPriceUsd).toBe('1')
    })

    it('never prices COPm from the list, even if the list sends a price', () => {
      const listed = { ...copm, priceUsd: `${1 / 3400}` }
      expect(swapPriceCheck(listed, usdt, ref).sellPriceUsd).toBeNull()
      expect(swapPriceCheck(usdt, listed, ref).buyPriceUsd).toBeNull()
    })

    it('prices gold from a fresh feed only', () => {
      const fresh = { goldPriceUsd: 4000, goldPriceFetchedAt: Date.now() - 60_000 }
      const old = { ...fresh, goldPriceFetchedAt: Date.now() - 20 * 60_000 }
      expect(swapPriceCheck(usdt, xaut0, fresh).buyPriceUsd).toBe(4000)
      expect(swapPriceCheck(usdt, xaut0, old).buyPriceUsd).toBeNull()
    })
  })

  describe('isNoGoodPriceError', () => {
    it.each([
      [new SwapQuoteGuardError('price_too_far', 'squid'), true],
      [new SwapQuoteGuardError('price_unverifiable', 'mento'), false],
      [new SwapQuoteGuardError('slippage_too_wide', 'squid'), true],
      [new SwapQuoteGuardError('target_not_allowed', 'squid'), false],
      [
        new Error(
          'SWAP_UPSTREAM_TRANSIENT:502:{"error":"squid_unavailable","code":"swap_unavailable"}'
        ),
        false,
      ],
      [new Error('{"error":"squid_rate_limited"}'), false],
      [
        new Error(
          'SWAP_UPSTREAM_TRANSIENT:502:{"reason":"price_impact_too_high","price_impact":{"max_bps":500}}'
        ),
        true,
      ],
      ['not an error', false],
    ])('%s -> %s', (error, expected) => {
      expect(isNoGoodPriceError(error)).toBe(expected)
    })
  })

  describe('a quote without impact or minimum (the Railway fallback)', () => {
    const railway = (tx: Partial<FetchQuoteResponse['unvalidatedSwapTransaction']> = {}) =>
      quote({ tx: { estimatedPriceImpact: null, ...tx }, details: { guaranteedBuyAmount: null } })
    const dollars = {
      walletAddress: WALLET,
      sellToken: USDT,
      buyToken: USDM,
      sellAmount: '10000000',
      priceCheck: swapPriceCheck(usdt, usdm),
    }
    const dollarQuote = () =>
      quote({
        tx: { estimatedPriceImpact: null, sellAmount: '10000000', buyAmount: usdmFor(0.4) },
        details: { guaranteedBuyAmount: null, worstCaseSellAmount: '10000000' },
      })

    it('refuses Pesos to Dólares: no list price for Pesos and no impact', () => {
      const noPrice = { ...request, priceCheck: swapPriceCheck(copm, usdt) }
      expect(reason(() => assertSwapQuoteSafe(railway(), noPrice))).toBe('price_unverifiable')
    })

    it('refuses an exact-in dollar swap without the least it delivers', () => {
      expect(reason(() => assertSwapQuoteSafe(dollarQuote(), dollars))).toBe('price_unverifiable')
    })

    it('still checks an exact-out dollar swap on its prices and worst case', () => {
      const exactOut = { ...dollars, sellAmount: undefined }
      expect(reason(() => assertSwapQuoteSafe(dollarQuote(), exactOut))).toBe(undefined)
    })

    it('is a refusal for price, but not one a smaller amount fixes', () => {
      let error: unknown
      try {
        assertSwapQuoteSafe(dollarQuote(), dollars)
      } catch (e) {
        error = e
      }
      expect(isPriceUnverifiableError(error)).toBe(true)
      expect(isNoGoodPriceError(error)).toBe(false)
      expect(isPriceRefusal(error)).toBe(true)
    })

    it('does not call every provider down a price refusal', () => {
      const down = new Error(
        'SWAP_UPSTREAM_TRANSIENT:502:{"error":"squid_unavailable","code":"swap_unavailable","providers_tried":["squid","uniswap-v4","mento"]}'
      )
      expect(isPriceRefusal(down)).toBe(false)
    })
  })

  describe('noGoodPriceMaxSellAmount', () => {
    const body = (estimate: unknown) =>
      new Error(
        `SWAP_UPSTREAM_TRANSIENT:502:${JSON.stringify({
          reason: 'price_impact_too_high',
          price_impact: { max_bps: 500, rejected: [], max_sell_amount_estimate: estimate },
        })}`
      )

    it.each([
      ['776000', '776000'],
      [null, null],
      ['0', null],
      ['-5', null],
      ['1e21', null],
      [776000, null],
    ])('estimate %s -> %s', (estimate, expected) => {
      expect(noGoodPriceMaxSellAmount(body(estimate))).toBe(expected)
    })

    it('ignores errors without a JSON body', () => {
      expect(noGoodPriceMaxSellAmount(new Error('timeout'))).toBeNull()
      expect(noGoodPriceMaxSellAmount('776000')).toBeNull()
    })
  })
})

describe('assertUniswapV4BuildTxSafe', () => {
  it('accepts the Universal Router with no value', () => {
    expect(() =>
      assertUniswapV4BuildTxSafe({ to: UNISWAP_UNIVERSAL_ROUTER, data: '0x12', value: '0' })
    ).not.toThrow()
  })

  it('refuses another target or a native value', () => {
    expect(reason(() => assertUniswapV4BuildTxSafe({ to: OTHER, data: '0x12', value: '0' }))).toBe(
      'target_not_allowed'
    )
    expect(
      reason(() =>
        assertUniswapV4BuildTxSafe({ to: UNISWAP_UNIVERSAL_ROUTER, data: '0x12', value: '5' })
      )
    ).toBe('unexpected_value')
  })
})

describe('guardSwapQuote', () => {
  beforeEach(() => jest.mocked(captureBusinessError).mockClear())

  it('reports one refusal with the provider and reason, then rethrows', () => {
    expect(() => guardSwapQuote(quote({ tx: { to: OTHER } }), request, 'gold')).toThrow(
      SwapQuoteGuardError
    )
    expect(captureBusinessError).toHaveBeenCalledTimes(1)
    expect(captureBusinessError).toHaveBeenCalledWith(expect.any(SwapQuoteGuardError), {
      feature: 'gold',
      provider: 'squid',
      action: 'quote_guard_failed',
      errorCode: 'target_not_allowed',
      extra: { rawProvider: 'squid' },
    })
  })

  it('reports nothing for a safe quote', () => {
    expect(guardSwapQuote(quote(), request, 'swap')).toBe('squid')
    expect(captureBusinessError).not.toHaveBeenCalled()
  })
})
