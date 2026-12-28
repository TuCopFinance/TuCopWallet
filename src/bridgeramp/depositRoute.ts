import BigNumber from 'bignumber.js'
import type { SwapPriceCost } from 'src/swap/quoteGuards'
import { isRampPriceRefusal } from 'src/bridgeramp/priceRefusal'
import { useEffect, useRef, useState } from 'react'
import { Address, encodeFunctionData, erc20Abi, getAddress, Hex, isAddress } from 'viem'
import {
  COPM_ADDRESS_CELO,
  COPM_DECIMALS,
  MentoOracleUnavailableError,
  NoFairCopmPriceError,
  MentoQuote,
  USDC_ADDRESS_CELO,
  USDC_DECIMALS,
  minAmountOut,
  quoteMentoSwap,
} from 'src/bridgeramp/mentoRouter'
import {
  BRIDGE_RAMP_SLIPPAGE_BPS,
  RampCall,
  buildBridgeDepositConversionCalls,
} from 'src/bridgeramp/swapCalls'
import {
  assertPermit2SwapRequest,
  CopmSwapError,
  isAllowedCopmSwapRouter,
} from 'src/swap/copmToExactUsdc'
import { normalizeSwapProvider } from 'src/swap/quoteGuards'
import { MAX_SWAP_FEE_PERCENTAGE, PERMIT2, UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import { useSelector } from 'src/redux/hooks'
import Logger from 'src/utils/Logger'
import networkConfig, { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { SwapReferencePrices, swapReferencePricesSelector } from 'src/swap/referencePrices'

const TAG = 'bridgeramp/depositRoute'

const USDC_TO_COPM_SLIPPAGE_PERCENTAGE = '1'
// How far the route's minimum may sit under the reference rate: the slippage
// band the app quotes with, plus our fee at its ceiling.
const MIN_OUT_BAND = new BigNumber(0.03).plus(new BigNumber(MAX_SWAP_FEE_PERCENTAGE).div(100))

// One price for "exactly this USDC to COPm in the user's own wallet", whichever
// route gave it, with the two calls to sign: an approve of exactly amountIn
// USDC to the router, then the router's swap.
interface DepositRouteQuote {
  route: 'backend' | 'mento'
  provider?: string
  amountIn: bigint
  amountOut: bigint
  // COPm the swap guarantees.
  minOut: bigint
  copPerUsd: BigNumber
  quotedAt: number
  router: Address
  calls: RampCall[]
  swapGas?: bigint
  swapEstimatedGasUse?: bigint
  // What the price costs; only the backend route measures it.
  priceCost: SwapPriceCost | null
  // A wallet without code on the two-pool route: `router` is Permit2 and the
  // swap call is a placeholder the signing saga fills from build-tx.
  permit2?: UniswapV4Permit2Metadata
}

export interface DepositRouteTokens {
  usdcToken: TokenBalance
  copmToken: TokenBalance
  feeCurrencies: TokenBalance[]
  referencePrices?: SwapReferencePrices
}

function wholeUsdc(amount: bigint) {
  return new BigNumber(amount.toString()).shiftedBy(-USDC_DECIMALS)
}

function wholeCopm(amount: bigint) {
  return new BigNumber(amount.toString()).shiftedBy(-COPM_DECIMALS)
}

function copmBaseUnits(amount: BigNumber): bigint {
  return BigInt(amount.shiftedBy(COPM_DECIMALS).integerValue(BigNumber.ROUND_FLOOR).toFixed(0))
}

// COPm per USDC to hold a route's minimum against: Mento's spot while its
// price is live, else the rate the app already shows for both tokens. Null
// when there is neither, and then nothing is signed.
async function referenceCopPerUsd(
  usdcIn: bigint,
  tokens: DepositRouteTokens
): Promise<BigNumber | null> {
  try {
    return (await quoteMentoSwap('usdcToCopm', usdcIn)).copPerUsd
  } catch {
    // No live Mento price: fall back to the token prices.
  }
  const usdcUsd = tokens.usdcToken.priceUsd
  const copmUsd = tokens.copmToken.priceUsd
  if (!usdcUsd || !copmUsd || !usdcUsd.gt(0) || !copmUsd.gt(0)) return null
  return usdcUsd.div(copmUsd)
}

function assertDepositMinOut(minOut: bigint, usdcIn: bigint, reference: BigNumber | null) {
  if (minOut <= BigInt(0)) throw new CopmSwapError('no_route', 'quote guarantees no COPm')
  if (!reference) throw new CopmSwapError('no_route', 'no reference rate for the minimum')
  const floor = wholeUsdc(usdcIn).times(reference).times(new BigNumber(1).minus(MIN_OUT_BAND))
  if (wholeCopm(minOut).lt(floor)) {
    throw new CopmSwapError('invalid_quote', 'minimum under the reference rate')
  }
}

function buildExactApprove(router: Address, usdcIn: bigint): RampCall {
  return {
    to: USDC_ADDRESS_CELO,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [router, usdcIn] }),
    value: BigInt(0),
  }
}

// The route with our fee first (our backend: Squid, then Uniswap, then
// Mento's contracts), checked here before anything is built.
async function quoteBackendDeposit(
  walletAddress: Address,
  usdcIn: bigint,
  tokens: DepositRouteTokens
): Promise<DepositRouteQuote> {
  const quotedAt = Math.floor(Date.now() / 1000)
  const quote = await fetchSwapQuoteForExecution({
    fromTokenId: tokens.usdcToken.tokenId,
    toTokenId: tokens.copmToken.tokenId,
    amount: usdcIn.toString(),
    walletAddress,
    slippagePercentage: USDC_TO_COPM_SLIPPAGE_PERCENTAGE,
    fromToken: tokens.usdcToken,
    toToken: tokens.copmToken,
    referencePrices: tokens.referencePrices,
    feeCurrencies: tokens.feeCurrencies,
    feature: 'bridgeramp',
    // The shown loss row decides the 5% stop. Recargar has no checkbox, so
    // a row over 5% is refused like any price refusal.
    shownCostDecides: true,
  })
  // This conversion signs one call after another and never sends a batch.
  if (quote.batchCalls) {
    throw new CopmSwapError('no_route', `unsupported route ${quote.provider}`)
  }
  if (quote.swapType !== 'same-chain') {
    throw new CopmSwapError('invalid_quote', `unsupported route ${quote.provider}`)
  }
  if (quote.buyTokenAddress?.toLowerCase() !== COPM_ADDRESS_CELO.toLowerCase()) {
    throw new CopmSwapError('invalid_quote', 'quote output is not COPm')
  }
  if (BigInt(quote.sellAmount) !== usdcIn) {
    throw new CopmSwapError('invalid_quote', 'quote sells another amount')
  }
  const { swapCall, permit2 } = quote
  if (swapCall.from.toLowerCase() !== walletAddress.toLowerCase()) {
    throw new CopmSwapError('invalid_quote', 'swap is not from the wallet')
  }
  if (swapCall.value && BigInt(swapCall.value) !== BigInt(0)) {
    throw new CopmSwapError('invalid_quote', 'swap carries value')
  }
  if (permit2) {
    if (
      normalizeSwapProvider(quote.provider) !== 'uniswap-v4' ||
      quote.allowanceTarget?.toLowerCase() !== PERMIT2.toLowerCase() ||
      swapCall.to.toLowerCase() !== UNISWAP_UNIVERSAL_ROUTER.toLowerCase() ||
      !swapCall.gas ||
      BigInt(swapCall.gas) <= BigInt(0)
    ) {
      throw new CopmSwapError('invalid_quote', 'permit2 quote is not Permit2 and the router')
    }
  } else {
    if (
      !isAddress(quote.allowanceTarget) ||
      swapCall.to.toLowerCase() !== quote.allowanceTarget.toLowerCase()
    ) {
      throw new CopmSwapError('invalid_quote', 'swap target is not the quote router')
    }
    if (!isAllowedCopmSwapRouter(quote.provider, quote.allowanceTarget)) {
      throw new CopmSwapError('invalid_quote', `router not allowed for ${quote.provider}`)
    }
    if (!swapCall.data || swapCall.data === '0x') {
      throw new CopmSwapError('invalid_quote', 'swap has no calldata')
    }
  }
  const amountOut = BigInt(quote.swapAmount.TO.integerValue(BigNumber.ROUND_FLOOR).toFixed(0))
  let minOut = quote.guaranteedBuyAmount
    ? BigInt(quote.guaranteedBuyAmount)
    : copmBaseUnits(wholeUsdc(usdcIn).times(quote.guaranteedPrice ?? 0))
  if (minOut > amountOut) minOut = amountOut
  // The router call build-tx returns enforces the body's minimum, not more.
  if (permit2) {
    const floor = BigInt(permit2.buildTxRequest?.minBuyAmount ?? 0)
    if (floor < minOut) minOut = floor
  }
  assertDepositMinOut(minOut, usdcIn, await referenceCopPerUsd(usdcIn, tokens))
  if (permit2) {
    assertPermit2SwapRequest(permit2, {
      walletAddress,
      sellTokenAddress: USDC_ADDRESS_CELO,
      amountIn: usdcIn,
      minBuyAmount: minOut,
      expectedBuyAmount: amountOut,
    })
  }
  const router = getAddress(quote.allowanceTarget)
  const swapTo = permit2 ? UNISWAP_UNIVERSAL_ROUTER : router
  return {
    route: 'backend',
    provider: quote.provider,
    amountIn: usdcIn,
    amountOut,
    minOut,
    copPerUsd: wholeCopm(amountOut).div(wholeUsdc(usdcIn)),
    quotedAt,
    router,
    calls: [
      buildExactApprove(router, usdcIn),
      { to: swapTo, data: (permit2 ? '0x' : swapCall.data) as Hex, value: BigInt(0) },
    ],
    swapGas: swapCall.gas ? BigInt(swapCall.gas) : undefined,
    ...(permit2 && { swapEstimatedGasUse: BigInt(swapCall.gas), permit2 }),
    priceCost: quote.priceCost ?? null,
  }
}

function fromMento(quote: MentoQuote, user: Address): DepositRouteQuote {
  const calls = buildBridgeDepositConversionCalls({ quote, user })
  return {
    route: 'mento',
    amountIn: quote.amountIn,
    amountOut: quote.amountOut,
    minOut: minAmountOut(quote, BRIDGE_RAMP_SLIPPAGE_BPS),
    copPerUsd: quote.copPerUsd,
    quotedAt: quote.quotedAt,
    router: getAddress(calls[calls.length - 1].to),
    calls,
    priceCost: null,
  }
}

// Backend route first; the wallet's own Mento quote only when that one gives
// nothing usable. Throws MentoOracleUnavailableError when both are out, so
// nothing can be signed and the USDC stays as Dolares.
export async function quoteDepositConversionRoute(
  walletAddress: Address,
  usdcIn: bigint,
  tokens: DepositRouteTokens | null
): Promise<DepositRouteQuote> {
  try {
    if (!tokens) throw new Error('tokens not loaded')
    return await quoteBackendDeposit(walletAddress, usdcIn, tokens)
  } catch (error) {
    if (isRampPriceRefusal(error)) throw new NoFairCopmPriceError(error)
    Logger.warn(TAG, 'primary route unavailable, trying the fallback', error)
  }
  return fromMento(await quoteMentoSwap('usdcToCopm', usdcIn), walletAddress)
}

// A price for the screens. Signs nothing. One probe runs at a time and an
// answer is reused for PROBE_CACHE_MS, so screens that mount, refresh and
// re-render do not stack quotes on the backend.
const PROBE_CACHE_MS = 45_000
// Amount the step-1 test quote asks for, before any deposit exists: US$50.
export const DEPOSIT_PROBE_USDC = BigInt(50_000_000)

type DepositProbe =
  | { state: 'ready'; quote: DepositRouteQuote }
  | { state: 'unavailable' }
  | { state: 'error' }

// Only a request that got no answer is worth a "check your connection": a
// backend or Mento that answered without a usable price means no Pesos now.
function isNetworkFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (['AbortError', 'TimeoutError', 'HttpRequestError'].includes(error.name)) return true
  return /network request failed|network connection was lost|ECONNREFUSED|ENOTFOUND|timed out/i.test(
    error.message
  )
}

const probeCache = new Map<string, { at: number; result: DepositProbe }>()
let probeQueue: Promise<unknown> = Promise.resolve()

export function probeDepositConversion(
  walletAddress: Address,
  usdcIn: bigint,
  tokens: DepositRouteTokens | null,
  force = false
): Promise<DepositProbe> {
  const key = `${walletAddress.toLowerCase()}:${usdcIn.toString()}`
  const cached = probeCache.get(key)
  if (!force && cached && Date.now() - cached.at < PROBE_CACHE_MS) {
    return Promise.resolve(cached.result)
  }
  const run = probeQueue.then(async (): Promise<DepositProbe> => {
    const again = probeCache.get(key)
    if (!force && again && Date.now() - again.at < PROBE_CACHE_MS) return again.result
    let result: DepositProbe
    try {
      result = {
        state: 'ready',
        quote: await quoteDepositConversionRoute(walletAddress, usdcIn, tokens),
      }
    } catch (error) {
      if (isNetworkFailure(error)) {
        Logger.warn(TAG, 'deposit probe got no answer', error)
        result = { state: 'error' }
      } else {
        if (!(error instanceof MentoOracleUnavailableError)) {
          Logger.warn(TAG, 'deposit probe found no price', error)
        }
        result = { state: 'unavailable' }
      }
    }
    probeCache.set(key, { at: Date.now(), result })
    return result
  })
  probeQueue = run.catch(() => undefined)
  return run
}

export function clearDepositProbeCache() {
  probeCache.clear()
}

export function useDepositRouteTokens(): DepositRouteTokens | null {
  const copmToken = useTokenInfo(COPM_TOKEN_ID_MAINNET)
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )
  const referencePrices = useSelector(swapReferencePricesSelector)
  if (!copmToken || !usdcToken) return null
  return { copmToken, usdcToken, feeCurrencies, referencePrices }
}

type DepositRouteState = { state: 'idle' } | { state: 'loading' } | DepositProbe

// Live conversion price for `usdcIn` on screen, asked again every `refreshMs`.
// Bumping `retryKey` asks again at once, past the cache.
export function useDepositRoute(
  walletAddress: string | null,
  usdcIn: bigint | null,
  refreshMs: number = 60_000,
  retryKey: number = 0
): DepositRouteState {
  const tokens = useDepositRouteTokens()
  const [routeState, setRouteState] = useState<DepositRouteState>({ state: 'idle' })
  const amountKey = usdcIn === null ? null : usdcIn.toString()
  // Balances tick often; the latest are read at quote time instead of re-quoting on each change.
  const tokensRef = useRef(tokens)
  tokensRef.current = tokens
  const tokensReady = !!tokens

  useEffect(() => {
    if (amountKey === null || !walletAddress || !tokensReady) {
      setRouteState({ state: amountKey === null || !walletAddress ? 'idle' : 'loading' })
      return
    }
    let active = true
    const ask = (force: boolean) => {
      probeDepositConversion(walletAddress as Address, BigInt(amountKey), tokensRef.current, force)
        .then((result) => {
          if (active) setRouteState(result)
        })
        .catch((error) => Logger.warn(TAG, 'deposit probe failed', error))
    }
    setRouteState({ state: 'loading' })
    ask(retryKey > 0)
    const refresh = setInterval(() => ask(false), refreshMs)
    return () => {
      active = false
      clearInterval(refresh)
    }
  }, [amountKey, walletAddress, tokensReady, refreshMs, retryKey])

  return routeState
}
