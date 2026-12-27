import BigNumber from 'bignumber.js'
import {
  BusinessFeature,
  BusinessProvider,
  captureBusinessError,
} from 'src/sentry/captureBusinessError'
import {
  GuardedSwapProvider,
  MAX_PERMIT2_APPROVE_SECONDS,
  MAX_SWAP_FEE_PERCENTAGE,
  MENTO_BIPOOL_MANAGER,
  MENTO_BROKER,
  MENTO_POOL_FACTORIES,
  MENTO_ROUTER,
  PERMIT2,
  SWAP_FEE_COLLECTOR,
  SWAP_PROVIDER_CONTRACTS,
  SWAP_TOKENS,
  UNISWAP_UNIVERSAL_ROUTER,
  UNISWAP_V3_SWAP_ROUTER_02,
} from 'src/swap/swapContracts'
import { FetchQuoteResponse, SwapPriceImpact } from 'src/swap/types'
import networkConfig from 'src/web3/networkConfig'
import { canSendAcceptedLoss } from 'src/swap/swapQuoteRequest'
import { Hex, decodeFunctionData, erc20Abi, parseAbi, zeroAddress } from 'viem'
import { SwapReferencePrices } from 'src/swap/referencePrices'
import { isDollarTokenAddress, SWAP_LOSS_TIERS, SWAP_PRICE_LIMITS } from 'src/swap/priceLimits'

export type { GuardedSwapProvider } from 'src/swap/swapContracts'

export type SwapQuoteGuardReason =
  | 'unknown_provider'
  | 'target_not_allowed'
  | 'spender_not_allowed'
  | 'token_mismatch'
  | 'recipient_mismatch'
  | 'sell_amount_too_high'
  | 'unexpected_value'
  | 'missing_calldata'
  | 'fee_recipient_mismatch'
  | 'fee_too_high'
  | 'collector_unknown'
  | 'call_not_allowed'
  | 'sell_amount_unbounded'
  | 'approve_expiration_too_long'
  | 'price_too_far'
  | 'price_unverifiable'
  | 'slippage_too_wide'

export class SwapQuoteGuardError extends Error {
  constructor(
    readonly reason: SwapQuoteGuardReason,
    readonly provider: string,
    detail?: string
  ) {
    super(detail ? `swap quote refused: ${reason} (${detail})` : `swap quote refused: ${reason}`)
    this.name = 'SwapQuoteGuardError'
  }
}

export function isSwapQuoteGuardError(error: unknown): error is SwapQuoteGuardError {
  return error instanceof SwapQuoteGuardError
}

// A served quote whose cost row would show more than 5%: the figure the
// person sees decides, so it is signed only after they accept that loss.
// No offer means the row is over the 15% stop.
export class SwapLossNeedsAcceptanceError extends SwapQuoteGuardError {
  constructor(
    readonly offer: LossOffer | null,
    provider: string,
    detail?: string
  ) {
    super('price_too_far', provider, detail)
    this.name = 'SwapLossNeedsAcceptanceError'
  }
}

export function isLossNeedsAcceptanceError(error: unknown): error is SwapLossNeedsAcceptanceError {
  return error instanceof SwapLossNeedsAcceptanceError
}

// Only the reason marks a price refusal: code swap_unavailable alone means
// every provider failed, and a smaller amount would not help.
const NO_GOOD_PRICE_BACKEND_REASON = /"reason"\s*:\s*"price_impact_too_high"/

// The backend's estimate of the most it could swap at a fair price, in base
// units of the sell token. Only a suggestion: a new quote always decides.
export function noGoodPriceMaxSellAmount(error: unknown): string | null {
  if (!(error instanceof Error) || !error.message) return null
  const start = error.message.indexOf('{')
  if (start < 0) return null
  try {
    const body = JSON.parse(error.message.slice(start))
    const raw = body?.price_impact?.max_sell_amount_estimate
    return typeof raw === 'string' && /^[0-9]+$/.test(raw) && raw !== '0' ? raw : null
  } catch {
    return null
  }
}

// Why the backend refused, when it says so. Only these are acted on; any
// other value (or none) keeps today's texts. A closed market is never a
// reason by itself: the real quote decides.
export type QuoteRefusalDetail =
  | 'amount_too_large'
  | 'loss_too_large'
  | 'no_price'
  | 'provider_failure'
const QUOTE_REFUSAL_DETAILS: readonly string[] = [
  'amount_too_large',
  'loss_too_large',
  'no_price',
  'provider_failure',
]

export function quoteRefusalDetail(error: unknown): QuoteRefusalDetail | null {
  if (isLossNeedsAcceptanceError(error)) return error.offer ? 'amount_too_large' : 'loss_too_large'
  if (!(error instanceof Error) || !error.message) return null
  const start = error.message.indexOf('{')
  if (start < 0) return null
  try {
    const body = JSON.parse(error.message.slice(start))
    const detail = body?.reason_detail ?? body?.details?.reason_detail
    return typeof detail === 'string' && QUOTE_REFUSAL_DETAILS.includes(detail)
      ? (detail as QuoteRefusalDetail)
      : null
  } catch {
    return null
  }
}

function refusalBody(error: unknown): Record<string, any> | null {
  if (!(error instanceof Error) || !error.message) return null
  const start = error.message.indexOf('{')
  if (start < 0) return null
  try {
    const body = JSON.parse(error.message.slice(start))
    return body && typeof body === 'object' ? body : null
  } catch {
    return null
  }
}

// A refusal over the 5% stop that the person may accept: the backend measured
// the whole loss against a named reference, and it is at most the 15% stop.
export interface LossOffer {
  // What the person agrees to lose: the shown figure in bps, rounded up, at
  // most the 15% stop. Sent back as acceptedImpactBps and checked against
  // the row of the quote that is signed.
  totalBps: number
  // What the person may lose on the least the route guarantees: the backend's
  // total after the route's slippage, rounded up to one decimal. Same basis
  // as the review's cost row.
  percent: string
  side: 'sell' | 'buy'
  // The loss in whole units of that side's token, rounded up to what the
  // screen shows.
  amount: string
  // The guaranteed minimum received, in whole units of the buy token.
  receive: string | null
}

interface OfferToken {
  tokenId: string
  decimals: number
}

function isOfferDollar(token: OfferToken) {
  return isDollarTokenAddress(token.tokenId.split(':')[1])
}

export function lossOffer(
  error: unknown,
  sellToken: OfferToken | undefined,
  buyToken: OfferToken | undefined,
  sellAmount: BigNumber,
  slippagePercent: BigNumber.Value
): LossOffer | null {
  if (!sellToken || !buyToken || !sellAmount.gt(0)) return null
  if (isOfferDollar(sellToken) && isOfferDollar(buyToken)) return null
  if (!canSendAcceptedLoss()) return null
  if (isLossNeedsAcceptanceError(error)) return error.offer
  const body = refusalBody(error)
  if ((body?.reason_detail ?? body?.details?.reason_detail) !== 'amount_too_large') return null
  const impact = body?.price_impact ?? body?.details?.price_impact
  const raw = Number(impact?.total_loss_bps)
  if (!Number.isFinite(raw) || !impact?.reference || impact.reference === 'none') return null
  const backendBps = Math.ceil(raw)
  if (
    backendBps <= SWAP_LOSS_TIERS.acceptPercent * 100 ||
    backendBps > SWAP_LOSS_TIERS.stopPercent * 100
  ) {
    return null
  }
  // The refusal carries no expected amount, so the route's slippage is taken
  // in full: never less than the cost row of the quote that follows.
  const slippage = new BigNumber(slippagePercent)
  if (!slippage.isFinite() || slippage.lt(0) || slippage.gte(100)) return null
  const kept = new BigNumber(1)
    .minus(new BigNumber(backendBps).div(10_000))
    .times(new BigNumber(1).minus(slippage.div(100)))
  const percent = new BigNumber(1)
    .minus(kept)
    .times(100)
    .decimalPlaces(8)
    .decimalPlaces(1, BigNumber.ROUND_UP)
  if (percent.gt(SWAP_LOSS_TIERS.stopPercent)) return null
  const isPesos = (token: OfferToken) => token.tokenId === networkConfig.copmTokenId
  const side: 'sell' | 'buy' | null = isPesos(sellToken)
    ? 'sell'
    : isPesos(buyToken)
      ? 'buy'
      : isOfferDollar(sellToken)
        ? 'sell'
        : isOfferDollar(buyToken)
          ? 'buy'
          : null
  if (!side) return null
  const sideToken = side === 'sell' ? sellToken : buyToken
  let lost: BigNumber
  if (side === 'sell') {
    lost = sellAmount.times(percent).div(100)
  } else {
    const guaranteed = new BigNumber(impact.guaranteed_buy_amount ?? NaN)
    if (!guaranteed.isFinite() || !guaranteed.gt(0)) return null
    lost = guaranteed
      .shiftedBy(-buyToken.decimals)
      .times(percent)
      .div(new BigNumber(100).minus(percent))
  }
  const amount = lost.decimalPlaces(isPesos(sideToken) ? 0 : 2, BigNumber.ROUND_UP)
  const guaranteedRaw = new BigNumber(impact.guaranteed_buy_amount ?? NaN)
  const receive = guaranteedRaw.isFinite()
    ? guaranteedRaw.shiftedBy(-buyToken.decimals).toFixed()
    : null
  return {
    totalBps: acceptedBpsOf(percent),
    percent: percent.toFixed(1),
    side,
    amount: amount.toFixed(),
    receive,
  }
}

function acceptedBpsOf(percent: BigNumber.Value): number {
  return Math.min(
    new BigNumber(percent).times(100).integerValue(BigNumber.ROUND_UP).toNumber(),
    SWAP_LOSS_TIERS.stopPercent * 100
  )
}

// On a review with a measured quote, the notice and the checkbox show the
// cost row's own figure, so the person never accepts less than the row.
export function offerAtQuoteCost(
  offer: LossOffer,
  cost: SwapPriceCost | null | undefined
): LossOffer {
  if (!cost?.measured) return offer
  return {
    ...offer,
    totalBps: acceptedBpsOf(cost.percent),
    percent: cost.percent,
    side: cost.side,
    amount: cost.amount,
  }
}

// The backend's measured whole loss on a quote it served, our fee in it.
export function quoteTotalLossBps(quote: FetchQuoteResponse): number | null {
  const impact = quote.details.price_impact
  const raw = Number(impact?.total_loss_bps)
  if (!Number.isFinite(raw) || !impact?.reference || impact.reference === 'none') return null
  return raw
}

// One count per backend refusal, so the price brakes can be tuned.
export function reportQuoteRefusal(bodyText: string, flow: 'swap' | 'gold') {
  const detail = quoteRefusalDetail(new Error(bodyText))
  if (!detail && !NO_GOOD_PRICE_BACKEND_REASON.test(bodyText)) return
  captureBusinessError(new Error('Swap quote refused'), {
    feature: 'swap',
    provider: 'internal',
    action: 'price_guard',
    errorCode: detail ?? 'price_impact_too_high',
    extra: { flow },
  })
}

// No route gives a fair price for this amount right now (our own check or
// the backend's): another amount may still work.
export function isNoGoodPriceError(error: unknown): boolean {
  if (isSwapQuoteGuardError(error)) {
    return error.reason === 'price_too_far' || error.reason === 'slippage_too_wide'
  }
  return error instanceof Error && NO_GOOD_PRICE_BACKEND_REASON.test(error.message ?? '')
}

// The quote came without what the price check needs (no impact, no minimum),
// so it was not signed. Another amount does not change that.
export function isPriceUnverifiableError(error: unknown): boolean {
  return isSwapQuoteGuardError(error) && error.reason === 'price_unverifiable'
}

// Refused for its price, checked or not: no other route may take the swap
// without the same check.
export function isPriceRefusal(error: unknown): boolean {
  return isNoGoodPriceError(error) || isPriceUnverifiableError(error)
}

export interface SwapQuoteRequest {
  walletAddress: string
  sellToken: string
  buyToken: string
  // Smallest units. Set on exact-in requests; the quote may never sell more.
  sellAmount?: string
  sellIsNative?: boolean
  // False for planning quotes that carry no tx to sign. Defaults to true.
  executable?: boolean
  priceCheck?: SwapQuotePriceCheck
  // Slippage the request asked for. Defaults to SWAP_PRICE_LIMITS.maxSlippagePercent.
  maxSlippagePercent?: number
  // The whole loss, in basis points with our fee in it, that the person
  // accepted for this request (sent as acceptedImpactBps). Lifts the 5% stop
  // up to it, never past SWAP_LOSS_TIERS.stopPercent. Never saved.
  acceptedLossBps?: number
  // Screens that can show the loss checkbox: a measured cost row over 5%
  // needs the loss accepted. Others (the multi-coin legs) keep the stop on
  // the backend's total.
  shownCostDecides?: boolean
}

export interface SwapQuotePriceCheck {
  sellPriceUsd?: BigNumber.Value | null
  buyPriceUsd?: BigNumber.Value | null
  sellDecimals: number
  buyDecimals: number
}

interface PricedToken {
  tokenId: string
  priceUsd?: BigNumber.Value | null
  decimals: number
}

// Same age the Vender oro screens accept for the gold feed.
const GOLD_REFERENCE_MAX_AGE_MS = 15 * 60 * 1000

function referencePriceUsd(
  token: PricedToken,
  ref: SwapReferencePrices | undefined
): BigNumber.Value | null | undefined {
  // A listed COPm price would be the oracle rate, several points off the
  // pools, so COPm is always checked by the quote's own price impact.
  if (token.tokenId === networkConfig.copmTokenId) return null
  if (positivePrice(token.priceUsd) || !ref) return token.priceUsd
  if (token.tokenId === networkConfig.xaut0TokenId) {
    const fresh =
      !!ref.goldPriceFetchedAt && Date.now() - ref.goldPriceFetchedAt <= GOLD_REFERENCE_MAX_AGE_MS
    return fresh ? ref.goldPriceUsd : null
  }
  return token.priceUsd
}

export function swapPriceCheck(
  sell: PricedToken,
  buy: PricedToken | undefined,
  referencePrices?: SwapReferencePrices
): SwapQuotePriceCheck {
  return {
    sellPriceUsd: referencePriceUsd(sell, referencePrices),
    buyPriceUsd: buy ? referencePriceUsd(buy, referencePrices) : null,
    sellDecimals: sell.decimals,
    buyDecimals: buy?.decimals ?? 0,
  }
}

export interface SwapCall {
  to: string
  data: string
  value?: string | bigint | null
}

interface CallContext {
  provider: GuardedSwapProvider
  walletAddress: string
  sellToken: string
  buyToken: string
  sellIsNative: boolean
  sellBound?: bigint
  feePercentage: BigNumber
}

// SwapRouter02 recipient sentinels: address(1) = msg.sender, address(2) = the router.
const V3_MSG_SENDER = '0x0000000000000000000000000000000000000001'
const V3_ADDRESS_THIS = '0x0000000000000000000000000000000000000002'

const swapRouter02Abi = parseAbi([
  'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])',
  'function multicall(bytes32 previousBlockhash, bytes[] data) payable returns (bytes[])',
  'function multicall(bytes[] data) payable returns (bytes[])',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256)',
  'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256)',
  'function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) params) payable returns (uint256)',
  'function exactOutput((bytes path, address recipient, uint256 amountOut, uint256 amountInMaximum) params) payable returns (uint256)',
  'function sweepToken(address token, uint256 amountMinimum, address recipient) payable',
  'function sweepToken(address token, uint256 amountMinimum) payable',
  'function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable',
  'function sweepTokenWithFee(address token, uint256 amountMinimum, uint256 feeBips, address feeRecipient) payable',
  'function refundETH() payable',
])

const mentoRouterAbi = parseAbi([
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (address from, address to, address factory)[] routes, address to, uint256 deadline) returns (uint256[])',
])

const mentoBrokerAbi = parseAbi([
  'function swapIn(address exchangeProvider, bytes32 exchangeId, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOutMin) returns (uint256)',
])

const permit2Abi = parseAbi([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
])

function sameAddress(a?: string | null, b?: string | null): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase()
}

function inList(address: string | null | undefined, list: readonly string[]): boolean {
  return list.some((entry) => sameAddress(address, entry))
}

function toBigInt(value: string | bigint | number | null | undefined): bigint {
  if (value === null || value === undefined || value === '') return BigInt(0)
  return BigInt(value)
}

export function normalizeSwapProvider(raw: string | null | undefined): GuardedSwapProvider | null {
  if (!raw) return null
  const key = raw.toLowerCase().replace(/_/g, '-')
  if (key === 'squid' || key === 'squid-router') return 'squid'
  if (key === 'uniswap-v4' || key === 'uniswap-v3' || key === 'mento') return key
  return null
}

export function swapBusinessProvider(raw: string | null | undefined): BusinessProvider {
  return normalizeSwapProvider(raw) ?? 'internal'
}

function fail(reason: SwapQuoteGuardReason, ctx: { provider: string }, detail?: string): never {
  throw new SwapQuoteGuardError(reason, ctx.provider, detail)
}

function maxFeeAmount(ctx: CallContext): bigint | undefined {
  if (ctx.sellBound === undefined) return undefined
  const fee = new BigNumber(ctx.sellBound.toString())
    .multipliedBy(ctx.feePercentage)
    .dividedBy(100)
    .integerValue(BigNumber.ROUND_CEIL)
  return BigInt(fee.toFixed(0))
}

function requireCollector(ctx: CallContext, feeRecipient: string) {
  if (!SWAP_FEE_COLLECTOR) fail('collector_unknown', ctx)
  if (!sameAddress(feeRecipient, SWAP_FEE_COLLECTOR)) fail('fee_recipient_mismatch', ctx)
}

function v3PathTokens(path: Hex): string[] {
  const hex = path.slice(2)
  const tokens: string[] = []
  for (let i = 0; i + 40 <= hex.length; i += 46) {
    tokens.push(`0x${hex.slice(i, i + 40)}`)
  }
  return tokens
}

function checkV3Calldata(data: Hex, ctx: CallContext) {
  let decoded
  try {
    decoded = decodeFunctionData({ abi: swapRouter02Abi, data })
  } catch {
    fail('call_not_allowed', ctx, 'v3 calldata')
  }
  const inner: Hex[] =
    decoded.functionName === 'multicall'
      ? [...(decoded.args[decoded.args.length - 1] as readonly Hex[])]
      : [data]

  let swappedToRouter = false
  let sweptToWallet = false
  const feeBipsLimit = ctx.feePercentage.multipliedBy(100)

  const checkRecipient = (recipient: string) => {
    if (sameAddress(recipient, ctx.walletAddress) || sameAddress(recipient, V3_MSG_SENDER)) return
    if (
      sameAddress(recipient, V3_ADDRESS_THIS) ||
      sameAddress(recipient, UNISWAP_V3_SWAP_ROUTER_02)
    ) {
      swappedToRouter = true
      return
    }
    fail('recipient_mismatch', ctx)
  }
  const checkTokens = (tokens: string[]) => {
    if (tokens.length < 2 || !tokens.every((t) => inList(t, SWAP_TOKENS))) {
      fail('token_mismatch', ctx)
    }
  }
  const checkAmountIn = (tokenIn: string, amountIn: bigint) => {
    if (
      sameAddress(tokenIn, ctx.sellToken) &&
      ctx.sellBound !== undefined &&
      amountIn > ctx.sellBound
    ) {
      fail('sell_amount_too_high', ctx)
    }
  }

  for (const callData of inner) {
    let call
    try {
      call = decodeFunctionData({ abi: swapRouter02Abi, data: callData })
    } catch {
      fail('call_not_allowed', ctx, 'v3 inner call')
    }
    switch (call.functionName) {
      case 'exactInputSingle': {
        const p = call.args[0]
        checkTokens([p.tokenIn, p.tokenOut])
        checkAmountIn(p.tokenIn, p.amountIn)
        checkRecipient(p.recipient)
        break
      }
      case 'exactOutputSingle': {
        const p = call.args[0]
        checkTokens([p.tokenIn, p.tokenOut])
        checkAmountIn(p.tokenIn, p.amountInMaximum)
        checkRecipient(p.recipient)
        break
      }
      case 'exactInput': {
        const p = call.args[0]
        const tokens = v3PathTokens(p.path)
        checkTokens(tokens)
        checkAmountIn(tokens[0], p.amountIn)
        checkRecipient(p.recipient)
        break
      }
      case 'exactOutput': {
        const p = call.args[0]
        const tokens = v3PathTokens(p.path)
        checkTokens(tokens)
        checkAmountIn(tokens[tokens.length - 1], p.amountInMaximum)
        checkRecipient(p.recipient)
        break
      }
      case 'sweepToken': {
        if (call.args.length === 3 && !sameAddress(call.args[2], ctx.walletAddress)) {
          fail('recipient_mismatch', ctx)
        }
        sweptToWallet = true
        break
      }
      case 'sweepTokenWithFee': {
        const [recipient, feeBips, feeRecipient] =
          call.args.length === 5
            ? [call.args[2], call.args[3], call.args[4]]
            : [ctx.walletAddress, call.args[2], call.args[3]]
        if (!sameAddress(recipient, ctx.walletAddress)) fail('recipient_mismatch', ctx)
        if (new BigNumber(feeBips.toString()).gt(feeBipsLimit)) fail('fee_too_high', ctx)
        requireCollector(ctx, feeRecipient)
        sweptToWallet = true
        break
      }
      case 'refundETH':
        break
      default:
        fail('call_not_allowed', ctx, `v3 ${call.functionName}`)
    }
  }
  if (swappedToRouter && !sweptToWallet) fail('recipient_mismatch', ctx, 'output left in router')
}

function checkMentoRouterCalldata(data: Hex, ctx: CallContext) {
  let decoded
  try {
    decoded = decodeFunctionData({ abi: mentoRouterAbi, data })
  } catch {
    fail('call_not_allowed', ctx, 'mento router call')
  }
  const [amountIn, amountOutMin, routes, recipient] = decoded.args
  if (!routes.length) fail('call_not_allowed', ctx, 'empty route')
  let from: string = ctx.sellToken
  for (const hop of routes) {
    if (!sameAddress(hop.from, from) || !inList(hop.to, SWAP_TOKENS)) fail('token_mismatch', ctx)
    if (!inList(hop.factory, MENTO_POOL_FACTORIES)) fail('target_not_allowed', ctx, 'pool factory')
    from = hop.to
  }
  if (!sameAddress(from, ctx.buyToken)) fail('token_mismatch', ctx)
  if (!sameAddress(recipient, ctx.walletAddress)) fail('recipient_mismatch', ctx)
  if (amountOutMin === BigInt(0)) fail('call_not_allowed', ctx, 'no minimum out')
  checkApproveAmount(amountIn, ctx, 'mento amountIn')
}

function checkProviderContractCall(call: SwapCall, ctx: CallContext) {
  const data = call.data as Hex
  if (sameAddress(call.to, UNISWAP_V3_SWAP_ROUTER_02)) {
    checkV3Calldata(data, ctx)
    return
  }
  if (sameAddress(call.to, PERMIT2)) {
    let decoded
    try {
      decoded = decodeFunctionData({ abi: permit2Abi, data })
    } catch {
      fail('call_not_allowed', ctx, 'permit2 call')
    }
    const [token, spender, amount, expiration] = decoded.args
    if (!sameAddress(token, ctx.sellToken)) fail('token_mismatch', ctx)
    if (!sameAddress(spender, UNISWAP_UNIVERSAL_ROUTER)) fail('spender_not_allowed', ctx)
    checkApproveAmount(amount, ctx, 'permit2 approve')
    if (expiration > Math.floor(Date.now() / 1000) + MAX_PERMIT2_APPROVE_SECONDS) {
      fail('approve_expiration_too_long', ctx)
    }
    return
  }
  if (sameAddress(call.to, MENTO_BROKER)) {
    let decoded
    try {
      decoded = decodeFunctionData({ abi: mentoBrokerAbi, data })
    } catch {
      fail('call_not_allowed', ctx, 'broker call')
    }
    const [exchangeProvider, , tokenIn, tokenOut, amountIn] = decoded.args
    if (!sameAddress(exchangeProvider, MENTO_BIPOOL_MANAGER)) fail('target_not_allowed', ctx)
    if (!inList(tokenIn, SWAP_TOKENS) || !inList(tokenOut, SWAP_TOKENS)) fail('token_mismatch', ctx)
    if (
      sameAddress(tokenIn, ctx.sellToken) &&
      ctx.sellBound !== undefined &&
      amountIn > ctx.sellBound
    ) {
      fail('sell_amount_too_high', ctx)
    }
  }
  if (sameAddress(call.to, MENTO_ROUTER)) {
    checkMentoRouterCalldata(data, ctx)
    return
  }
  // Squid router and the Universal Router are checked by
  // address only: their calldata is a route program the wallet cannot verify.
}

function sameCall(a: SwapCall, b: SwapCall): boolean {
  return (
    sameAddress(a.to, b.to) &&
    (a.data ?? '').toLowerCase() === (b.data ?? '').toLowerCase() &&
    toBigInt(a.value) === toBigInt(b.value)
  )
}

function isTransferCall(call: SwapCall): boolean {
  try {
    return decodeFunctionData({ abi: erc20Abi, data: call.data as Hex }).functionName === 'transfer'
  } catch {
    return false
  }
}

function checkApproveAmount(amount: bigint, ctx: CallContext, detail: string) {
  if (ctx.sellBound === undefined) fail('sell_amount_unbounded', ctx, detail)
  if (amount > ctx.sellBound) fail('sell_amount_too_high', ctx, detail)
}

function checkTokenCall(call: SwapCall, ctx: CallContext) {
  let decoded
  try {
    decoded = decodeFunctionData({ abi: erc20Abi, data: call.data as Hex })
  } catch {
    fail('call_not_allowed', ctx, 'token call')
  }
  if (decoded.functionName === 'approve') {
    const [spender, amount] = decoded.args
    if (!sameAddress(call.to, ctx.sellToken)) fail('token_mismatch', ctx, 'approve')
    if (!inList(spender, SWAP_PROVIDER_CONTRACTS[ctx.provider].spenders)) {
      fail('spender_not_allowed', ctx)
    }
    checkApproveAmount(amount, ctx, 'approve')
    return
  }
  if (decoded.functionName === 'transfer') {
    const [recipient, amount] = decoded.args
    if (!sameAddress(call.to, ctx.sellToken)) fail('token_mismatch', ctx, 'fee transfer')
    requireCollector(ctx, recipient)
    const limit = maxFeeAmount(ctx)
    if (limit === undefined || amount > limit) fail('fee_too_high', ctx)
    return
  }
  fail('call_not_allowed', ctx, `token ${decoded.functionName}`)
}

function assertCallSafe(call: SwapCall, ctx: CallContext) {
  if (toBigInt(call.value) !== BigInt(0) && !ctx.sellIsNative) fail('unexpected_value', ctx)
  if (inList(call.to, SWAP_PROVIDER_CONTRACTS[ctx.provider].targets)) {
    checkProviderContractCall(call, ctx)
    return
  }
  if (inList(call.to, SWAP_TOKENS)) {
    checkTokenCall(call, ctx)
    return
  }
  fail('target_not_allowed', ctx)
}

function feePercentageOf(quote: FetchQuoteResponse): BigNumber {
  const raw =
    quote.details.fee?.percentage ??
    quote.unvalidatedSwapTransaction.appFeePercentageIncludedInPrice ??
    '0'
  return new BigNumber(raw)
}

function positivePrice(value: BigNumber.Value | null | undefined): BigNumber | null {
  if (value === null || value === undefined || value === '') return null
  const price = new BigNumber(value)
  return price.isFinite() && price.gt(0) ? price : null
}

// One smallest unit of the gap is rounding, not slippage: on a 6-decimal
// token (gold) a small amount's minimum rounds by more than the cap
// (368 quoted, 364 guaranteed is 1.09%).
function gapPercent(expected: BigNumber, worst: BigNumber): BigNumber {
  const gap = BigNumber.max(expected.minus(worst).abs().minus(1), 0)
  return gap.div(expected).times(100)
}

// The quoted amounts at the app's own USD prices, held to the pair's limit
// plus our fee; without both prices, the quote's own price impact is held to
// the pair's limit. The route's slippage (guaranteed vs quoted) has its own
// cap, so the worst case is the limit, plus the slippage cap, plus the fee.
function checkPriceLoss(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  feePercentage: BigNumber,
  base: { provider: string }
) {
  const tx = quote.unvalidatedSwapTransaction
  const details = quote.details
  const check = request.priceCheck
  const pairLimit =
    isDollarTokenAddress(request.sellToken) && isDollarTokenAddress(request.buyToken)
      ? SWAP_PRICE_LIMITS.maxDollarToDollarPercent
      : SWAP_PRICE_LIMITS.maxImpactPercent

  const slippageCap = new BigNumber(
    request.maxSlippagePercent ?? SWAP_PRICE_LIMITS.maxSlippagePercent
  ).plus(SWAP_PRICE_LIMITS.slippageRoundingPercent)

  const quotedBuy = new BigNumber(tx.buyAmount)
  const quotedSell = new BigNumber(tx.sellAmount)
  if (!quotedBuy.isFinite() || !quotedBuy.gt(0) || !quotedSell.isFinite() || !quotedSell.gt(0)) {
    fail('price_unverifiable', base, 'amounts')
  }
  // Exact-in: without the least it delivers, the route's slippage is unknown.
  if (request.sellAmount && !details.guaranteedBuyAmount) {
    fail('price_unverifiable', base, 'no minimum')
  }
  if (details.guaranteedBuyAmount) {
    const guaranteed = new BigNumber(details.guaranteedBuyAmount)
    if (!guaranteed.isFinite() || gapPercent(quotedBuy, guaranteed).gt(slippageCap)) {
      fail('slippage_too_wide', base, 'buy')
    }
  }
  if (details.worstCaseSellAmount) {
    const worstSell = new BigNumber(details.worstCaseSellAmount)
    if (
      !worstSell.isFinite() ||
      (worstSell.gt(quotedSell) && gapPercent(quotedSell, worstSell).gt(slippageCap))
    ) {
      fail('slippage_too_wide', base, 'sell')
    }
  }

  if (
    request.acceptedLossBps !== undefined &&
    !(isDollarTokenAddress(request.sellToken) && isDollarTokenAddress(request.buyToken))
  ) {
    checkAcceptedLoss(quote, request, request.acceptedLossBps, base)
    return
  }

  const sellPrice = positivePrice(check?.sellPriceUsd)
  const buyPrice = positivePrice(check?.buyPriceUsd)
  if (check && sellPrice && buyPrice) {
    const sellUsd = quotedSell.shiftedBy(-check.sellDecimals).times(sellPrice)
    const buyUsd = quotedBuy.shiftedBy(-check.buyDecimals).times(buyPrice)
    const loss = sellUsd.minus(buyUsd).div(sellUsd).times(100)
    if (!loss.isFinite()) fail('price_unverifiable', base, 'amounts')
    if (loss.gt(feePercentage.plus(pairLimit))) {
      fail('price_too_far', base, `loss ${loss.toFixed(2)}%`)
    }
    checkPriceCost(quote, request, base)
    return
  }

  const rawImpact = tx.estimatedPriceImpact
  if (rawImpact === null || rawImpact === undefined || rawImpact === '') {
    fail('price_unverifiable', base, 'no price')
  }
  const impact = new BigNumber(rawImpact)
  if (!impact.isFinite()) fail('price_unverifiable', base, 'impact')
  if (impact.abs().gt(pairLimit)) fail('price_too_far', base, `impact ${impact.toFixed(2)}%`)
  checkPriceCost(quote, request, base)
}

// A two-step purchase checked as one swap (see swap/twoStep/nextLeg.ts).
export function assertCombinedPriceSafe(quote: FetchQuoteResponse, request: SwapQuoteRequest) {
  const base = { provider: quote.details?.swapProvider ?? 'unknown' }
  checkPriceLoss(quote, request, feePercentageOf(quote), base)
}

// With an accepted loss only the backend's measured total counts: without
// it nothing over the 5% stop is signed.
function checkAcceptedLoss(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  acceptedLossBps: number,
  base: { provider: string }
) {
  const impact = quote.details.price_impact
  const total = bpsToPercent(impact?.total_loss_bps)
  if (!total || !impact?.reference || impact.reference === 'none') {
    fail('price_unverifiable', base, 'no total')
  }
  const accepted = new BigNumber(acceptedLossBps).div(100)
  // A total that moves but stays under the normal 5% stop still passes.
  const ceiling = BigNumber.min(
    BigNumber.max(accepted, SWAP_LOSS_TIERS.acceptPercent),
    SWAP_LOSS_TIERS.stopPercent
  )
  const cost = swapPriceCost(quote, request)
  if (total.gt(ceiling)) {
    // A worse price asks again, with the new figure; over 15% it is refused.
    askAgain(quote, request, cost, total, base, `total ${total.toFixed(2)}% over accepted`)
  }
  // The row signed is at most the row accepted, and never past the 15% stop.
  if (cost) {
    const allowed = BigNumber.min(
      accepted.plus(SHOWN_ROUNDING_PERCENT),
      SWAP_LOSS_TIERS.stopPercent
    )
    if (new BigNumber(cost.percent).gt(allowed)) {
      askAgain(quote, request, cost, total, base, `cost ${cost.percent}% over accepted`)
    }
  }
}

function askAgain(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  cost: SwapPriceCost | null,
  total: BigNumber,
  base: { provider: string },
  detail: string
): never {
  if (!cost?.measured) fail('price_too_far', base, detail)
  throw new SwapLossNeedsAcceptanceError(
    rowOffer(quote, request, cost, total),
    base.provider,
    detail
  )
}

// The offer at the cost row's own figure, or null over the 15% stop.
function rowOffer(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  cost: SwapPriceCost,
  total: BigNumber | null
): LossOffer | null {
  if (
    !total ||
    total.gt(SWAP_LOSS_TIERS.stopPercent) ||
    new BigNumber(cost.percent).gt(SWAP_LOSS_TIERS.stopPercent)
  ) {
    return null
  }
  const guaranteed = quote.details.guaranteedBuyAmount ?? quote.unvalidatedSwapTransaction.buyAmount
  const receive = request.priceCheck
    ? new BigNumber(guaranteed).shiftedBy(-request.priceCheck.buyDecimals).toFixed()
    : null
  return {
    totalBps: acceptedBpsOf(cost.percent),
    percent: cost.percent,
    side: cost.side,
    amount: cost.amount,
    receive,
  }
}

// The cost row rounds up to one decimal.
const SHOWN_ROUNDING_PERCENT = 0.1

// The stop holds on the backend's own figure (the whole loss, our fee in it)
// and on the cost the review shows (on the least the route guarantees), so
// nothing over it is signable by either measure.
function checkPriceCost(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  base: { provider: string }
) {
  if (isDollarTokenAddress(request.sellToken) && isDollarTokenAddress(request.buyToken)) return
  const total = bpsToPercent(quote.details.price_impact?.total_loss_bps)
  if (total && total.gt(SWAP_LOSS_TIERS.acceptPercent)) {
    fail('price_too_far', base, `total ${total.toFixed(2)}%`)
  }
  const cost = swapPriceCost(quote, request)
  if (!cost) return
  if (!cost.measured) {
    // The wallet's own figure is a lower bound: over the stop, no offer.
    if (new BigNumber(cost.limitPercent).gt(SWAP_LOSS_TIERS.acceptPercent)) {
      fail('price_too_far', base, `cost ${cost.percent}%`)
    }
    return
  }
  if (!total || !hasMarketReference(quote.details.price_impact?.reference)) {
    // Measured only by cost_bps: the backend would sign any loss, and an
    // accepted loss needs its total. Over 5% it stops here, with no offer:
    // on the row where the row decides, otherwise on the price alone.
    const shown = request.shownCostDecides ? cost.percent : cost.limitPercent
    if (new BigNumber(shown).gt(SWAP_LOSS_TIERS.acceptPercent)) {
      fail('price_too_far', base, `cost ${cost.percent}%`)
    }
    return
  }
  if (!request.shownCostDecides) return
  // Measured: the row the person sees decides both lines (coordinator,
  // 2026-12-27): over 5% only with an accepted loss, over 15% never.
  if (!new BigNumber(cost.percent).gt(SWAP_LOSS_TIERS.acceptPercent)) return
  throw new SwapLossNeedsAcceptanceError(
    rowOffer(quote, request, cost, total),
    base.provider,
    `cost ${cost.percent}%`
  )
}

export interface SwapPriceCost {
  // What the swap costs on the least the route guarantees: the price and our
  // fee. Percent, rounded up to one decimal. Shown on every priced swap.
  percent: string
  // The same without our fee: what the 5% stop measures.
  limitPercent: string
  // Measured by the backend against a market reference. Otherwise it is a
  // lower bound.
  measured: boolean
  side: 'sell' | 'buy'
  // The same loss in whole units of that side's token, rounded up to what
  // the screen shows.
  amount: string
}

// The backend sends reference 'none' when it found no market price.
function hasMarketReference(reference: string | null | undefined): boolean {
  return !!reference && reference !== 'none'
}

// cost_bps, when measured against a market price. Against Squid's own price
// it says nothing about the market, so it is left out (never a 0).
function displayCostOf(impact: SwapPriceImpact | null | undefined): BigNumber | null {
  const reference = impact?.cost_reference
  if (!hasMarketReference(reference) || reference === 'squid') return null
  return bpsToPercent(impact?.cost_bps)
}

function bpsToPercent(raw: unknown): BigNumber | null {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null
  const value = new BigNumber(raw)
  return value.isFinite() && value.gte(0) ? value.div(100) : null
}

const COPM_ADDRESS = (networkConfig.copmTokenId.split(':')[1] ?? '').toLowerCase()

// What the price costs on a Pesos or Oro pair, or null when it cannot be
// told or the pair is two dollar tokens.
export function swapPriceCost(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest
): SwapPriceCost | null {
  const check = request.priceCheck
  const tx = quote.unvalidatedSwapTransaction
  const details = quote.details
  if (!check || !tx) return null
  const quotedSell = new BigNumber(tx.sellAmount)
  const quotedBuy = new BigNumber(tx.buyAmount)
  if (!quotedSell.isFinite() || !quotedSell.gt(0) || !quotedBuy.isFinite() || !quotedBuy.gt(0)) {
    return null
  }
  const guaranteed = details.guaranteedBuyAmount
    ? new BigNumber(details.guaranteedBuyAmount)
    : quotedBuy
  if (!guaranteed.isFinite() || !guaranteed.gt(0)) return null
  const rawFee = feePercentageOf(quote)
  const fee = rawFee.isFinite() && rawFee.gt(0) ? rawFee : new BigNumber(0)

  let percent: BigNumber
  let measured = false
  const impact = details.price_impact
  const total = bpsToPercent(impact?.total_loss_bps)
  const sellPrice = positivePrice(check.sellPriceUsd)
  const buyPrice = positivePrice(check.buyPriceUsd)
  // The backend measures the expected amount, and its figures include our
  // fee: add the route's slippage, take the fee out once.
  const onMinimum = (loss: BigNumber) =>
    new BigNumber(1)
      .minus(guaranteed.times(new BigNumber(1).minus(loss.div(100))).div(quotedBuy))
      .times(100)
      .minus(fee)
  const ownFigure =
    sellPrice && buyPrice
      ? (() => {
          const sellUsd = quotedSell.shiftedBy(-check.sellDecimals).times(sellPrice)
          const guaranteedUsd = guaranteed.shiftedBy(-check.buyDecimals).times(buyPrice)
          return sellUsd.minus(guaranteedUsd).div(sellUsd).times(100).minus(fee)
        })()
      : null
  const impactFigure = (() => {
    const rawImpact = tx.estimatedPriceImpact
    if (rawImpact === null || rawImpact === undefined || rawImpact === '') return null
    const routeImpact = new BigNumber(rawImpact).abs()
    if (!routeImpact.isFinite()) return null
    const kept = guaranteed.times(new BigNumber(1).minus(routeImpact.div(100))).div(quotedBuy)
    return new BigNumber(1).minus(kept).times(100)
  })()
  const walletFigure = ownFigure ?? impactFigure
  const cost = displayCostOf(impact)
  if (total && hasMarketReference(impact?.reference)) {
    // The higher backend figure is shown, and it is the one that decides.
    percent = onMinimum(cost ? BigNumber.max(total, cost) : total)
    measured = true
  } else if (cost) {
    // Without a total the backend cannot hold a swap on its cost: the app
    // shows it and decides on it, never under its own figure.
    percent = walletFigure ? BigNumber.max(onMinimum(cost), walletFigure) : onMinimum(cost)
    measured = true
  } else if (walletFigure) {
    percent = walletFigure
  } else {
    return null
  }
  if (!percent.isFinite() || percent.gte(100)) return null
  // What the person bears: the price and our fee. Never less than the fee.
  const whole = BigNumber.max(percent.plus(fee), fee)
  if (!whole.gt(0) || whole.gte(100)) return null
  // Division leaves digits far past what matters; drop them before rounding up.
  const shown = whole.decimalPlaces(8).decimalPlaces(1, BigNumber.ROUND_UP)
  const limitPercent = percent.decimalPlaces(8).decimalPlaces(1, BigNumber.ROUND_UP)

  const sell = request.sellToken.toLowerCase()
  const buy = request.buyToken.toLowerCase()
  const side: 'sell' | 'buy' =
    sell === COPM_ADDRESS
      ? 'sell'
      : buy === COPM_ADDRESS
        ? 'buy'
        : isDollarTokenAddress(sell) || !isDollarTokenAddress(buy)
          ? 'sell'
          : 'buy'
  const sideAddress = side === 'sell' ? sell : buy
  const lost =
    side === 'sell'
      ? quotedSell.shiftedBy(-check.sellDecimals).times(shown).div(100)
      : guaranteed.shiftedBy(-check.buyDecimals).times(shown).div(new BigNumber(100).minus(shown))
  const amount = lost.decimalPlaces(sideAddress === COPM_ADDRESS ? 0 : 2, BigNumber.ROUND_UP)
  return {
    percent: shown.toFixed(1),
    limitPercent: limitPercent.toFixed(1),
    measured,
    side,
    amount: amount.toFixed(),
  }
}

// One cost for a swap paid in several legs (Dolares from several coins). Null
// when any leg cannot tell its cost or the legs count it on different sides:
// never a made-up figure. The percent is weighted by each leg's dollar value.
export function combinePriceCosts(
  legs: { cost: SwapPriceCost | null | undefined; weightUsd: BigNumber.Value }[]
): SwapPriceCost | null {
  if (!legs.length) return null
  const side = legs[0].cost?.side
  let weight = new BigNumber(0)
  let percent = new BigNumber(0)
  let limit = new BigNumber(0)
  let amount = new BigNumber(0)
  for (const { cost, weightUsd } of legs) {
    const w = new BigNumber(weightUsd)
    if (!cost || cost.side !== side || !w.isFinite() || !w.gt(0)) return null
    const legPercent = new BigNumber(cost.percent)
    const legLimit = new BigNumber(cost.limitPercent)
    const legAmount = new BigNumber(cost.amount)
    if (!legPercent.isFinite() || !legLimit.isFinite() || !legAmount.isFinite()) return null
    weight = weight.plus(w)
    percent = percent.plus(legPercent.times(w))
    limit = limit.plus(legLimit.times(w))
    amount = amount.plus(legAmount)
  }
  if (!side) return null
  return {
    percent: percent.div(weight).decimalPlaces(8).decimalPlaces(1, BigNumber.ROUND_UP).toFixed(1),
    limitPercent: limit
      .div(weight)
      .decimalPlaces(8)
      .decimalPlaces(1, BigNumber.ROUND_UP)
      .toFixed(1),
    measured: legs.every(({ cost }) => cost?.measured),
    side,
    amount: amount.toFixed(),
  }
}

// Every swap with a price shows what it costs (user, 2026-12-27).
export function showsPriceCost(cost: SwapPriceCost | null | undefined): cost is SwapPriceCost {
  return !!cost && new BigNumber(cost.percent).gt(0)
}

function isOurBuildTxUrl(url: string): boolean {
  if (!url.startsWith('http://') && !url.startsWith('https://')) return true
  const base = networkConfig.tucopBackendBaseUrl.replace(/\/+$/, '')
  return url === base || url.startsWith(`${base}/`)
}

/**
 * Checks a /api/swap/quote response against what the wallet asked for and
 * the per-provider contract allowlist. Throws SwapQuoteGuardError; returns
 * the normalized provider when the quote is safe to sign.
 */
export function assertSwapQuoteSafe(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest
): GuardedSwapProvider {
  const rawProvider = quote.details?.swapProvider
  const provider = normalizeSwapProvider(rawProvider)
  if (!provider) fail('unknown_provider', { provider: String(rawProvider) })

  const tx = quote.unvalidatedSwapTransaction
  const details = quote.details
  const contracts = SWAP_PROVIDER_CONTRACTS[provider]
  const base = { provider }

  if (details.sellToken && !sameAddress(details.sellToken, request.sellToken)) {
    fail('token_mismatch', base, 'sellToken')
  }
  if (details.buyToken && !sameAddress(details.buyToken, request.buyToken)) {
    fail('token_mismatch', base, 'buyToken')
  }
  if (details.userAddress && !sameAddress(details.userAddress, request.walletAddress)) {
    fail('recipient_mismatch', base, 'userAddress')
  }
  if (tx.from && !sameAddress(tx.from, request.walletAddress)) {
    fail('recipient_mismatch', base, 'from')
  }

  const feePercentage = feePercentageOf(quote)
  if (
    !feePercentage.isFinite() ||
    feePercentage.lt(0) ||
    feePercentage.gt(MAX_SWAP_FEE_PERCENTAGE)
  ) {
    fail('fee_too_high', base)
  }
  if (
    details.fee?.recipient &&
    details.fee.collection !== 'none' &&
    SWAP_FEE_COLLECTOR &&
    !sameAddress(details.fee.recipient, SWAP_FEE_COLLECTOR)
  ) {
    fail('fee_recipient_mismatch', base)
  }
  // Mento has no fee hook: the backend charges the fee as a sell-token
  // transfer that must be the first call of the same atomic batch.
  if (details.feeCall) {
    const first = details.batchCalls?.[0]
    if (
      provider !== 'mento' ||
      details.fee?.collection !== 'separate_call' ||
      !first ||
      !sameCall(first, details.feeCall) ||
      !isTransferCall(details.feeCall)
    ) {
      fail('call_not_allowed', base, 'separate fee call')
    }
  }

  const requestedSell = request.sellAmount ? toBigInt(request.sellAmount) : undefined
  if (requestedSell !== undefined) {
    if (toBigInt(tx.sellAmount) > requestedSell) fail('sell_amount_too_high', base)
    if (details.worstCaseSellAmount && toBigInt(details.worstCaseSellAmount) > requestedSell) {
      fail('sell_amount_too_high', base, 'worstCaseSellAmount')
    }
  }
  // On exact-out with no worst case, the quoted sell amount is what the user
  // confirms on screen, so it bounds every approve.
  const quotedSell = toBigInt(tx.sellAmount)
  const sellBound =
    requestedSell ??
    (details.worstCaseSellAmount
      ? toBigInt(details.worstCaseSellAmount)
      : quotedSell > BigInt(0)
        ? quotedSell
        : undefined)

  const sellIsNative = !!request.sellIsNative
  if (!sellIsNative && toBigInt(tx.value) !== BigInt(0)) fail('unexpected_value', base)

  if (
    tx.allowanceTarget &&
    !sameAddress(tx.allowanceTarget, zeroAddress) &&
    !inList(tx.allowanceTarget, contracts.spenders)
  ) {
    fail('spender_not_allowed', base)
  }

  const ctx: CallContext = {
    provider,
    walletAddress: request.walletAddress,
    sellToken: request.sellToken,
    buyToken: request.buyToken,
    sellIsNative,
    sellBound,
    feePercentage,
  }
  const executable = request.executable ?? true
  if (executable && sellBound === undefined) fail('sell_amount_unbounded', base)
  const hasPrebuilt = !!details.batchCalls?.length || !!details.permit2

  if (executable && !tx.to) fail('target_not_allowed', base, 'missing to')
  if (tx.to) {
    if (!inList(tx.to, contracts.targets)) fail('target_not_allowed', base)
    if (!tx.data || tx.data === '0x') {
      if (executable && !hasPrebuilt) fail('missing_calldata', base)
    } else {
      checkProviderContractCall({ to: tx.to, data: tx.data, value: tx.value }, ctx)
    }
  }

  for (const call of details.batchCalls ?? []) {
    assertCallSafe(call, ctx)
  }
  if (details.permit2 && !isOurBuildTxUrl(details.permit2.buildTxUrl)) {
    fail('target_not_allowed', base, 'buildTxUrl')
  }

  if (executable) checkPriceLoss(quote, request, feePercentage, base)

  return provider
}

/** The swap tx returned by POST /api/swap/build-tx must target the Universal Router. */
export function assertUniswapV4BuildTxSafe(result: SwapCall): void {
  const ctx = { provider: 'uniswap-v4' }
  if (!sameAddress(result.to, UNISWAP_UNIVERSAL_ROUTER)) fail('target_not_allowed', ctx)
  if (toBigInt(result.value) !== BigInt(0)) fail('unexpected_value', ctx)
}

/**
 * assertSwapQuoteSafe plus one Sentry report per refusal. Call sites only
 * need to let the error bubble into their existing error state.
 */
export function guardSwapQuote(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  feature: BusinessFeature
): GuardedSwapProvider {
  try {
    return assertSwapQuoteSafe(quote, request)
  } catch (error) {
    // An offer to accept is a normal answer, not a failure.
    if (isSwapQuoteGuardError(error) && !(isLossNeedsAcceptanceError(error) && error.offer)) {
      captureBusinessError(error, {
        feature,
        provider: swapBusinessProvider(error.provider),
        action: 'quote_guard_failed',
        errorCode: error.reason,
        extra: { rawProvider: quote.details?.swapProvider },
      })
    }
    throw error
  }
}
