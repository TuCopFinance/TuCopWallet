import networkConfig from 'src/web3/networkConfig'
import { SwapLossNeedsAcceptanceError } from 'src/swap/quoteGuards'
import BigNumber from 'bignumber.js'
import {
  COPM_ADDRESS_CELO,
  MENTO_ROUTER_ADDRESS_CELO,
  MentoOracleUnavailableError,
  NoFairCopmPriceError,
  MentoQuote,
  quoteMentoSwap,
} from 'src/bridgeramp/mentoRouter'
import {
  WithdrawRouteTokens,
  buildWithdrawRouteCalls,
  quoteWithdrawRoute,
  usePrimaryWithdrawRoute,
} from 'src/bridgeramp/withdrawRoute'
import {
  CopmSwapError,
  CopmToUsdcExactInPlan,
  quoteCopmToUsdcExactIn,
} from 'src/swap/copmToExactUsdc'
import { TokenBalance } from 'src/tokens/slice'
import { encodeFunctionData, erc20Abi } from 'viem'
import { renderHook, waitFor } from '@testing-library/react-native'

import { SwapQuoteGuardError } from 'src/swap/quoteGuards'
jest.mock('src/swap/swapQuoteRequest', () => ({
  ...jest.requireActual('src/swap/swapQuoteRequest'),
  canSendAcceptedLoss: () => true,
}))
jest.mock('src/utils/Logger')
jest.mock('src/bridgeramp/mentoRouter', () => ({
  ...jest.requireActual('src/bridgeramp/mentoRouter'),
  quoteMentoSwap: jest.fn(),
}))
jest.mock('src/swap/copmToExactUsdc', () => ({
  ...jest.requireActual('src/swap/copmToExactUsdc'),
  quoteCopmToUsdcExactIn: jest.fn(),
}))

const mockBackend = jest.mocked(quoteCopmToUsdcExactIn)
const mockMento = jest.mocked(quoteMentoSwap)

const USER = '0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856'
const ROUTER = '0xce16F69375520ab01377ce7B88f5BA8C48F8D666'
const COPM_IN = BigInt('200000000000000000000000')

const copmToken = {
  tokenId: networkConfig.copmTokenId,
  address: COPM_ADDRESS_CELO,
  decimals: 18,
} as TokenBalance
const tokens: WithdrawRouteTokens = {
  copmToken,
  usdcToken: { tokenId: 'celo-mainnet:usdc' } as TokenBalance,
  feeCurrencies: [copmToken],
}

const plan = (overrides: Partial<CopmToUsdcExactInPlan> = {}): CopmToUsdcExactInPlan => ({
  provider: 'squid',
  copmIn: COPM_IN,
  usdcOut: BigInt(53_970_000),
  minUsdcOut: BigInt(53_700_000),
  allowanceTarget: ROUTER,
  transactions: [
    {
      from: USER,
      to: COPM_ADDRESS_CELO,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [ROUTER, COPM_IN] }),
    },
    { from: USER, to: ROUTER, data: '0x846a1bc6', value: BigInt(0) },
  ] as CopmToUsdcExactInPlan['transactions'],
  feeCurrency: copmToken,
  ...overrides,
})

const mentoQuote = (quotedAt: number): MentoQuote => ({
  direction: 'copmToUsdc',
  amountIn: COPM_IN,
  amountOut: BigInt(53_800_000),
  amountInWhole: new BigNumber('200000'),
  amountOutWhole: new BigNumber('53.8'),
  copPerUsd: new BigNumber('3717.47'),
  quotedAt,
})

const now = () => Math.floor(Date.now() / 1000)

beforeEach(() => {
  jest.clearAllMocks()
})

describe('quoteWithdrawRoute', () => {
  it('takes our backend route when it quotes, without touching the fallback', async () => {
    mockBackend.mockResolvedValue(plan())

    const quote = await quoteWithdrawRoute(USER, COPM_IN, tokens)

    expect(quote).toMatchObject({
      route: 'backend',
      amountIn: COPM_IN,
      minOut: BigInt(53_700_000),
      amountOut: BigInt(53_970_000),
    })
    expect(mockBackend).toHaveBeenCalledWith({ walletAddress: USER, copmIn: COPM_IN, ...tokens })
    expect(mockMento).not.toHaveBeenCalled()
  })

  it('falls back to the on-chain market when the backend fails and the market is open', async () => {
    mockBackend.mockRejectedValue(new CopmSwapError('no_route', 'none'))
    mockMento.mockResolvedValue(mentoQuote(now()))

    const quote = await quoteWithdrawRoute(USER, COPM_IN, tokens)

    expect(quote).toMatchObject({ route: 'mento', amountIn: COPM_IN })
    // 53,800,000 less 50 bps
    expect(quote.minOut).toBe(BigInt(53_531_000))
    expect(mockMento).toHaveBeenCalledWith('copmToUsdc', COPM_IN)
  })

  it.each([
    ['price_too_far', new SwapQuoteGuardError('price_too_far', 'squid')],
    ['price_unverifiable', new SwapQuoteGuardError('price_unverifiable', 'uniswap-v4')],
    [
      "the backend's price_impact_too_high",
      new Error('SWAP_UPSTREAM_TRANSIENT:502:{"reason":"price_impact_too_high"}'),
    ],
    [
      "the backend's amount_too_large",
      new Error('{"code":"swap_unavailable","reason_detail":"amount_too_large"}'),
    ],
    [
      "the backend's loss_too_large",
      new Error('{"code":"swap_unavailable","reason_detail":"loss_too_large"}'),
    ],
  ])('never takes the on-chain market after %s', async (_name, refusal) => {
    mockBackend.mockRejectedValue(refusal)
    mockMento.mockResolvedValue(mentoQuote(now()))

    await expect(quoteWithdrawRoute(USER, COPM_IN, tokens)).rejects.toBeInstanceOf(
      NoFairCopmPriceError
    )
    expect(mockMento).not.toHaveBeenCalled()
  })

  it('uses the fallback while balances are still loading', async () => {
    mockMento.mockResolvedValue(mentoQuote(now()))
    await expect(quoteWithdrawRoute(USER, COPM_IN, null)).resolves.toMatchObject({
      route: 'mento',
    })
    expect(mockBackend).not.toHaveBeenCalled()
  })

  it('gives no quote when the backend fails and the market is closed', async () => {
    mockBackend.mockRejectedValue(new Error('backend unreachable'))
    mockMento.mockRejectedValue(new MentoOracleUnavailableError())

    await expect(quoteWithdrawRoute(USER, COPM_IN, tokens)).rejects.toBeInstanceOf(
      MentoOracleUnavailableError
    )
  })
})

describe('buildWithdrawRouteCalls', () => {
  it('builds the checked calls for either route, both paying the wallet', async () => {
    mockBackend.mockResolvedValue(plan())
    const backendQuote = await quoteWithdrawRoute(USER, COPM_IN, tokens)
    const backendCalls = buildWithdrawRouteCalls(backendQuote, USER, backendQuote.quotedAt)
    expect(backendCalls.map((c) => c.to)).toEqual([COPM_ADDRESS_CELO, ROUTER])

    mockBackend.mockRejectedValue(new CopmSwapError('no_route', 'none'))
    mockMento.mockResolvedValue(mentoQuote(now()))
    const mentoCalls = buildWithdrawRouteCalls(
      await quoteWithdrawRoute(USER, COPM_IN, tokens),
      USER
    )
    expect(mentoCalls.map((c) => c.to)).toEqual([COPM_ADDRESS_CELO, MENTO_ROUTER_ADDRESS_CELO])
    expect(mentoCalls[1].data.toLowerCase()).toContain(USER.slice(2).toLowerCase())
  })

  it('refuses a stale quote, a router off the list or calls for another wallet', async () => {
    mockBackend.mockResolvedValue(plan())
    const quote = await quoteWithdrawRoute(USER, COPM_IN, tokens)
    expect(() => buildWithdrawRouteCalls(quote, USER, quote.quotedAt + 121)).toThrow()

    mockBackend.mockResolvedValue(plan({ provider: 'uniswap-v3' }))
    const offList = await quoteWithdrawRoute(USER, COPM_IN, tokens)
    expect(() => buildWithdrawRouteCalls(offList, USER, offList.quotedAt)).toThrow(
      'router not allowed for uniswap-v3'
    )

    mockBackend.mockResolvedValue(plan())
    const other = await quoteWithdrawRoute(USER, COPM_IN, tokens)
    expect(() =>
      buildWithdrawRouteCalls(other, '0x1111111111111111111111111111111111111111', other.quotedAt)
    ).toThrow('swap is not from the wallet')
  })
})

describe('usePrimaryWithdrawRoute', () => {
  const copmIn = BigInt('800000000000000000000000')
  const run = () => renderHook(() => usePrimaryWithdrawRoute(USER, copmIn, tokens, true))

  it.each([
    ['no route', new CopmSwapError('no_route', 'none'), false],
    ['an invalid quote', new CopmSwapError('invalid_quote', 'bad'), false],
    ['a network error', new Error('offline'), false],
    ['a COPm shortfall', new CopmSwapError('insufficient_copm', 'low'), true],
    ['a gas shortfall', new CopmSwapError('insufficient_gas', 'low'), true],
    [
      'a loss the person may accept',
      new SwapLossNeedsAcceptanceError(
        { totalBps: 720, percent: '7.2', side: 'sell', amount: '57600', receive: '230' },
        'squid'
      ),
      true,
    ],
    ['a loss over the stop', new SwapLossNeedsAcceptanceError(null, 'squid'), false],
    [
      'a backend refusal with a loss the person may accept',
      new Error(
        '{"code":"swap_unavailable","reason_detail":"amount_too_large","price_impact":{"total_loss_bps":720,"reference":"market"}}'
      ),
      true,
    ],
    [
      'a backend refusal over the stop',
      new Error(
        '{"code":"swap_unavailable","reason_detail":"loss_too_large","price_impact":{"total_loss_bps":1800,"reference":"market"}}'
      ),
      false,
    ],
  ])('reads %s as available=%s', async (_label, error, expected) => {
    mockBackend.mockRejectedValueOnce(error)
    const { result } = run()
    await waitFor(() => expect(result.current).toBe(expected))
  })

  it('is available when the route quotes', async () => {
    mockBackend.mockResolvedValueOnce({} as CopmToUsdcExactInPlan)
    const { result } = run()
    await waitFor(() => expect(result.current).toBe(true))
  })
})
