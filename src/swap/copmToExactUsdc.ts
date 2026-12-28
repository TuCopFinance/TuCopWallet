import BigNumber from 'bignumber.js'
import type { SwapPriceCost } from 'src/swap/quoteGuards'
import {
  Address,
  decodeFunctionData,
  Hex,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  parseEventLogs,
  TransactionReceipt,
} from 'viem'
import { lossOffer, normalizeSwapProvider } from 'src/swap/quoteGuards'
import { PERMIT2, SWAP_PROVIDER_CONTRACTS, UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'
import { BusinessFeature } from 'src/sentry/captureBusinessError'
import { TokenBalance } from 'src/tokens/slice'
import { Network } from 'src/transactions/types'
import { withLiveSpendBalances } from 'src/viem/feeCurrencyAtSend'
import {
  PreparedTransactionsResult,
  prepareTransactions,
  TransactionRequest,
} from 'src/viem/prepareTransactions'
import { SwapReferencePrices } from 'src/swap/referencePrices'
import networkConfig from 'src/web3/networkConfig'

// COPm -> an exact amount of USDC delivered to the user's own wallet, priced
// and built by our backend (/api/swap/quote, our integrator id). Shared by
// every flow that has to hand over USDC the user does not hold yet (Pagar,
// Retirar). Same-chain routes only: prebuilt calldata, or a Permit2 router call
// built by build-tx after the signature (wallets without code).

export const COPM_TO_USDC_SLIPPAGE_PERCENTAGE = '1'
// Swapped on top of what a payment lacks, so a wallet holding only pesos can
// still pay the USDC transfer's network fee in USDC.
export const COPM_SWAP_FEE_BUFFER_USDC = '0.05'
const MAX_QUOTE_ATTEMPTS = 4
// First guess over the spot price, so most quotes cover on the first try.
const FIRST_GUESS_MARGIN = new BigNumber('1.03')

// The approve spender is also the swap target, so the router must be both a
// target and a spender of its provider. Permit2 is never a single-call router.
export function isAllowedCopmSwapRouter(provider: string, router: string): boolean {
  const key = normalizeSwapProvider(provider)
  if (!key) return false
  const r = router.toLowerCase()
  if (r === PERMIT2.toLowerCase()) return false
  const { targets, spenders } = SWAP_PROVIDER_CONTRACTS[key]
  return targets.some((a) => a.toLowerCase() === r) && spenders.some((a) => a.toLowerCase() === r)
}

export type CopmSwapErrorCode =
  | 'no_route'
  | 'insufficient_copm'
  | 'insufficient_gas'
  | 'invalid_quote'
  | 'output_short'

export class CopmSwapError extends Error {
  constructor(
    readonly code: CopmSwapErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'CopmSwapError'
  }
}

export interface CopmToUsdcPlan {
  copmIn: bigint
  // USDC the route guarantees after slippage; always >= the amount asked.
  minUsdcOut: bigint
  allowanceTarget: Address
  // [approve?, swap], fees prepared, ready for sendPreparedTransactions.
  transactions: TransactionRequest[]
  feeCurrency: TokenBalance
  // What the price costs on this quote, or null when it cannot be told.
  priceCost?: SwapPriceCost | null
  // A wallet without code on the two-pool route: the swap is a placeholder
  // that fillPermit2Swap builds after the signature, right before sending.
  permit2?: UniswapV4Permit2Metadata
}

export interface QuoteCopmForExactUsdcArgs {
  walletAddress: string
  usdcOut: bigint
  // Live balances: the COPm cap is its balance.
  copmToken: TokenBalance
  usdcToken: TokenBalance
  feeCurrencies: TokenBalance[]
  referencePrices?: SwapReferencePrices
  slippagePercentage?: string
  // Sentry feature for quote guard refusals. Defaults to swap.
  feature?: BusinessFeature
  acceptedLossBps?: number
}

// The COPm amount a refused quote was asked for, so the refusal can be told in Pesos.
const refusedCopmIn = new WeakMap<object, bigint>()

export function copmInOfRefusal(error: unknown): bigint | null {
  return error && typeof error === 'object' ? (refusedCopmIn.get(error) ?? null) : null
}

function toBaseUnits(amount: BigNumber.Value, decimals: number): bigint {
  return BigInt(
    new BigNumber(amount).shiftedBy(decimals).integerValue(BigNumber.ROUND_FLOOR).toFixed(0)
  )
}

function firstGuess(args: QuoteCopmForExactUsdcArgs, cap: bigint): bigint {
  const priceUsd = args.copmToken.priceUsd
  if (!priceUsd || !priceUsd.gt(0)) return cap
  const usdc = new BigNumber(args.usdcOut.toString()).shiftedBy(-args.usdcToken.decimals)
  const guess = toBaseUnits(usdc.div(priceUsd).times(FIRST_GUESS_MARGIN), args.copmToken.decimals)
  return guess > cap ? cap : guess
}

// Grows (or shrinks after a probe at the cap) the COPm input towards the one
// whose guaranteed output covers `needed`, never above `cap`.
export function nextCopmIn(current: bigint, minOut: bigint, needed: bigint, cap: bigint) {
  let next =
    minOut > BigInt(0)
      ? (current * needed * BigInt(102)) / (minOut * BigInt(100))
      : (current * BigInt(105)) / BigInt(100)
  if (minOut < needed && next <= current) next = (current * BigInt(105)) / BigInt(100)
  if (next > cap) next = cap
  return next
}

// The calls must be what the quote says and nothing else: an optional
// approve of at most copmIn (exactly, with exactApprove) of the sold token to
// the quote's router, then one call to that router from the user's wallet
// carrying no CELO.
export function assertCopmSwapTransactions(
  transactions: TransactionRequest[],
  expected: {
    walletAddress: string
    sellTokenAddress: string
    allowanceTarget: string
    copmIn: bigint
    exactApprove?: boolean
  }
) {
  const wallet = expected.walletAddress.toLowerCase()
  const router = expected.allowanceTarget.toLowerCase()
  if (transactions.length < (expected.exactApprove ? 2 : 1) || transactions.length > 2) {
    throw new CopmSwapError('invalid_quote', `unexpected call count ${transactions.length}`)
  }
  const swap = transactions[transactions.length - 1]
  if (swap.to?.toLowerCase() !== router) {
    throw new CopmSwapError('invalid_quote', 'swap target is not the quote router')
  }
  if (swap.from?.toLowerCase() !== wallet) {
    throw new CopmSwapError('invalid_quote', 'swap is not from the wallet')
  }
  if (!swap.data || swap.data === '0x') {
    throw new CopmSwapError('invalid_quote', 'swap has no calldata')
  }
  if (swap.value && BigInt(swap.value) !== BigInt(0)) {
    throw new CopmSwapError('invalid_quote', 'swap carries value')
  }
  if (transactions.length === 2) {
    const approve = transactions[0]
    if (approve.to?.toLowerCase() !== expected.sellTokenAddress.toLowerCase()) {
      throw new CopmSwapError('invalid_quote', 'approve is not on the sold token')
    }
    if (approve.value && BigInt(approve.value) !== BigInt(0)) {
      throw new CopmSwapError('invalid_quote', 'approve carries value')
    }
    let decoded
    try {
      decoded = decodeFunctionData({ abi: erc20Abi, data: approve.data! })
    } catch {
      throw new CopmSwapError('invalid_quote', 'approve calldata does not decode')
    }
    if (decoded.functionName !== 'approve') {
      throw new CopmSwapError('invalid_quote', 'first call is not an approve')
    }
    const [spender, amount] = decoded.args as [Address, bigint]
    if (spender.toLowerCase() !== router) {
      throw new CopmSwapError('invalid_quote', 'approve spender is not the quote router')
    }
    if (amount > expected.copmIn) {
      throw new CopmSwapError('invalid_quote', 'approve above the amount sold')
    }
    if (expected.exactApprove && amount !== expected.copmIn) {
      throw new CopmSwapError('invalid_quote', 'approve is not the amount sold')
    }
  }
}

function sameAddress(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase()
}

function toBigIntOrNull(value: unknown): bigint | null {
  try {
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint'
      ? BigInt(value)
      : null
  } catch {
    return null
  }
}

export interface Permit2SwapExpectation {
  walletAddress: string
  sellTokenAddress: string
  amountIn: bigint
  // The least buy token the plan relies on (a payment, a transfer, a minimum).
  minBuyAmount: bigint
  // What the route expects to deliver. The body's minimum must stay under it:
  // a minimum equal to the exact output reverts on the router's rounding.
  expectedBuyAmount?: bigint
}

// The signature may only let the Universal Router pull exactly the amount sold
// of the sold token from this wallet, and the body must keep the plan's minimum.
export function assertPermit2SwapRequest(
  permit2: UniswapV4Permit2Metadata,
  expected: Permit2SwapExpectation
) {
  const fail = (reason: string): never => {
    throw new CopmSwapError('invalid_quote', `permit2 ${reason}`)
  }
  const { typedData, buildTxRequest: body } = permit2
  const domain = (typedData?.domain ?? {}) as { verifyingContract?: unknown; chainId?: unknown }
  const message = (typedData?.message ?? {}) as {
    details?: { token?: unknown; amount?: unknown }
    spender?: unknown
  }
  if (typedData?.primaryType !== 'PermitSingle') fail('is not a PermitSingle')
  if (!sameAddress(domain.verifyingContract, PERMIT2)) fail('domain is not Permit2')
  if (toBigIntOrNull(domain.chainId) !== BigInt(networkConfig.viemChain[Network.Celo].id)) {
    fail('domain is another chain')
  }
  if (!sameAddress(message.spender, UNISWAP_UNIVERSAL_ROUTER)) fail('spender is not the router')
  if (!sameAddress(message.details?.token, expected.sellTokenAddress)) fail('token is not sold')
  if (toBigIntOrNull(message.details?.amount) !== expected.amountIn) fail('amount is not sold')
  if (!body) fail('has no build-tx body')
  if (!sameAddress(body.userAddress, expected.walletAddress)) fail('body is for another wallet')
  if (!sameAddress(body.permitToken, expected.sellTokenAddress)) fail('body permits another token')
  if (toBigIntOrNull(body.sellAmount) !== expected.amountIn) fail('body sells another amount')
  if (toBigIntOrNull(body.permitAmount) !== expected.amountIn) fail('body permits another amount')
  const minBuy = toBigIntOrNull(body.minBuyAmount)
  if (minBuy === null || minBuy < expected.minBuyAmount) fail('body minimum is under the plan')
  if (expected.expectedBuyAmount !== undefined && minBuy! >= expected.expectedBuyAmount) {
    fail('body minimum leaves no slippage margin')
  }
}

// A Permit2 plan is exactly [approve amountIn of the sold token to Permit2,
// one Universal Router call from the wallet with no CELO]. Before build-tx the
// router call is the '0x' placeholder; after it, the built calldata.
export function assertPermit2SwapTransactions(
  transactions: Pick<TransactionRequest, 'from' | 'to' | 'data' | 'value'>[],
  expected: { walletAddress: string; sellTokenAddress: string; amountIn: bigint; built: boolean }
) {
  const fail = (reason: string): never => {
    throw new CopmSwapError('invalid_quote', reason)
  }
  if (transactions.length !== 2) fail(`unexpected call count ${transactions.length}`)
  const [approve, swap] = transactions
  if (!sameAddress(approve.to, expected.sellTokenAddress)) fail('approve is not on the sold token')
  if (approve.value && BigInt(approve.value) !== BigInt(0)) fail('approve carries value')
  let decoded
  try {
    decoded = decodeFunctionData({ abi: erc20Abi, data: approve.data! })
  } catch {
    fail('approve calldata does not decode')
  }
  if (decoded!.functionName !== 'approve') fail('first call is not an approve')
  const [spender, amount] = decoded!.args as [Address, bigint]
  if (!sameAddress(spender, PERMIT2)) fail('approve spender is not Permit2')
  if (amount !== expected.amountIn) fail('approve is not the amount sold')
  if (!sameAddress(swap.to, UNISWAP_UNIVERSAL_ROUTER)) fail('swap target is not the router')
  if (!sameAddress(swap.from, expected.walletAddress)) fail('swap is not from the wallet')
  if (swap.value && BigInt(swap.value) !== BigInt(0)) fail('swap carries value')
  const hasData = !!swap.data && swap.data !== '0x'
  if (expected.built !== hasData) fail(expected.built ? 'swap has no calldata' : 'swap is built')
}

type ExecutionQuote = Awaited<ReturnType<typeof fetchSwapQuoteForExecution>>

function assertExecutableCopmQuote(quote: ExecutionQuote, copmIn: bigint, usdcAddress: string) {
  // A 7702 batch is never split into calls sent one by one.
  if (quote.batchCalls) {
    throw new CopmSwapError('no_route', `unsupported route ${quote.provider}`)
  }
  if (quote.swapType !== 'same-chain') {
    throw new CopmSwapError('invalid_quote', `unsupported route ${quote.provider}`)
  }
  if (!quote.buyTokenAddress || quote.buyTokenAddress.toLowerCase() !== usdcAddress.toLowerCase()) {
    throw new CopmSwapError('invalid_quote', 'quote output is not USDC')
  }
  if (!isAddress(quote.allowanceTarget) || BigInt(quote.sellAmount) > copmIn) {
    throw new CopmSwapError('invalid_quote', 'quote router or amount mismatch')
  }
  if (quote.permit2) {
    assertPermit2Quote(quote, copmIn)
    return
  }
  if (!isAllowedCopmSwapRouter(quote.provider, quote.allowanceTarget)) {
    throw new CopmSwapError('invalid_quote', `router not allowed for ${quote.provider}`)
  }
}

function assertPermit2Quote(quote: ExecutionQuote, copmIn: bigint) {
  if (BigInt(quote.sellAmount) !== copmIn) {
    throw new CopmSwapError('invalid_quote', 'permit2 quote sells another amount')
  }
  if (normalizeSwapProvider(quote.provider) !== 'uniswap-v4') {
    throw new CopmSwapError('invalid_quote', `permit2 from ${quote.provider}`)
  }
  if (!sameAddress(quote.allowanceTarget, PERMIT2)) {
    throw new CopmSwapError('invalid_quote', 'permit2 quote spender is not Permit2')
  }
  if (!sameAddress(quote.swapCall?.to, UNISWAP_UNIVERSAL_ROUTER)) {
    throw new CopmSwapError('invalid_quote', 'permit2 quote target is not the router')
  }
  if (!toBigIntOrNull(quote.swapCall?.gas)) {
    throw new CopmSwapError('invalid_quote', 'permit2 quote has no gas')
  }
}

// [exact approve to Permit2, placeholder router call] priced for fees. The
// router call carries the quote's gas, so it is never estimated before build-tx.
export async function preparePermit2SwapPlan(args: {
  quote: Pick<ExecutionQuote, 'swapCall'>
  walletAddress: string
  sellToken: TokenBalance
  amountIn: bigint
  feeCurrencies: TokenBalance[]
}): Promise<PreparedTransactionsResult> {
  const gas = BigInt(args.quote.swapCall.gas)
  return prepareApproveAndSwap({
    ...args,
    spender: PERMIT2,
    swap: { to: UNISWAP_UNIVERSAL_ROUTER, data: '0x', value: BigInt(0), gas },
  })
}

// Exact approve to the spender, then the swap call, priced together.
async function prepareApproveAndSwap(args: {
  walletAddress: string
  sellToken: TokenBalance
  amountIn: bigint
  feeCurrencies: TokenBalance[]
  spender: Address
  swap: { to: Address; data: Hex; value: bigint; gas: bigint }
}): Promise<PreparedTransactionsResult> {
  const from = args.walletAddress as Address
  const live = await withLiveSpendBalances({
    network: Network.Celo,
    spendToken: args.sellToken,
    feeCurrencies: args.feeCurrencies,
    address: from,
  })
  return prepareTransactions({
    feeCurrencies: live.feeCurrencies,
    spendToken: live.spendToken,
    spendTokenAmount: new BigNumber(args.amountIn.toString()),
    baseTransactions: [
      {
        from,
        to: args.sellToken.address as Address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [args.spender, args.amountIn],
        }),
      },
      { from, ...args.swap, _estimatedGasUse: args.swap.gas },
    ],
    throwOnSpendTokenAmountExceedsBalance: false,
    origin: 'bridge-ramp',
  })
}

// The router call build-tx returns enforces the body's minimum, so a
// Permit2 plan never counts on more than that.
function permit2MinOut(quote: ExecutionQuote, minOut: bigint): bigint {
  if (!quote.permit2) return minOut
  const floor = toBigIntOrNull(quote.permit2.buildTxRequest?.minBuyAmount)
  if (floor === null) throw new CopmSwapError('invalid_quote', 'permit2 body has no minimum')
  return floor < minOut ? floor : minOut
}

// Fee-priced calls for a checked quote: the route's own for a single-call
// router, the Permit2 pair otherwise.
async function planTransactions(
  quote: ExecutionQuote,
  args: { walletAddress: string; copmToken: TokenBalance; feeCurrencies: TokenBalance[] },
  copmIn: bigint,
  approvePair = false
): Promise<PreparedTransactionsResult> {
  if (!quote.permit2) {
    const prepared = quote.preparedTransactions
    // The quote leaves the approve out when the allowance already covers it.
    // Retirar keeps a fixed [approve, swap] pair so its sent log stays by
    // index, and decides on chain whether a logged approve is reused.
    if (!approvePair || prepared.type !== 'possible' || prepared.transactions.length !== 1) {
      return prepared
    }
    const swap = prepared.transactions[0]
    if (!swap.to || !swap.data || !swap.gas) return prepared
    return prepareApproveAndSwap({
      walletAddress: args.walletAddress,
      sellToken: args.copmToken,
      amountIn: copmIn,
      feeCurrencies: args.feeCurrencies,
      spender: getAddress(quote.allowanceTarget),
      swap: {
        to: swap.to,
        data: swap.data,
        value: BigInt(swap.value ?? 0),
        gas: BigInt(swap.gas),
      },
    })
  }
  return preparePermit2SwapPlan({
    quote,
    walletAddress: args.walletAddress,
    sellToken: args.copmToken,
    amountIn: copmIn,
    feeCurrencies: args.feeCurrencies,
  })
}

function assertPlanTransactions(
  quote: ExecutionQuote,
  transactions: TransactionRequest[],
  expected: {
    walletAddress: string
    sellTokenAddress: string
    copmIn: bigint
    exactApprove?: boolean
  }
) {
  if (quote.permit2) {
    assertPermit2SwapTransactions(transactions, {
      walletAddress: expected.walletAddress,
      sellTokenAddress: expected.sellTokenAddress,
      amountIn: expected.copmIn,
      built: false,
    })
    return
  }
  assertCopmSwapTransactions(transactions, {
    ...expected,
    allowanceTarget: getAddress(quote.allowanceTarget),
  })
}

function expectedOut(quote: ExecutionQuote): bigint {
  return BigInt(new BigNumber(quote.swapAmount.TO).integerValue(BigNumber.ROUND_FLOOR).toFixed(0))
}

function guaranteedUsdcOut(
  quote: ExecutionQuote,
  copmIn: bigint,
  copmToken: TokenBalance,
  usdcToken: TokenBalance
): bigint {
  return toBaseUnits(
    new BigNumber(copmIn.toString())
      .shiftedBy(-copmToken.decimals)
      .times(quote.guaranteedPrice ?? 0),
    usdcToken.decimals
  )
}

export async function quoteCopmForExactUsdc(
  args: QuoteCopmForExactUsdcArgs
): Promise<CopmToUsdcPlan> {
  const { walletAddress, usdcOut, copmToken, usdcToken, feeCurrencies } = args
  const slippagePercentage = args.slippagePercentage ?? COPM_TO_USDC_SLIPPAGE_PERCENTAGE
  if (usdcOut <= BigInt(0)) throw new CopmSwapError('invalid_quote', 'nothing to swap')
  if (!copmToken.address || !usdcToken.address) {
    throw new CopmSwapError('invalid_quote', 'token without address')
  }
  const cap = toBaseUnits(copmToken.balance, copmToken.decimals)
  if (cap <= BigInt(0)) throw new CopmSwapError('insufficient_copm', 'no COPm')

  let copmIn = firstGuess(args, cap)
  for (let attempt = 0; attempt < MAX_QUOTE_ATTEMPTS && copmIn > BigInt(0); attempt++) {
    const asked = copmIn
    let sizedUp: bigint | null = null
    const quote = await fetchSwapQuoteForExecution({
      fromTokenId: copmToken.tokenId,
      toTokenId: usdcToken.tokenId,
      amount: copmIn.toString(),
      walletAddress,
      slippagePercentage,
      fromToken: copmToken,
      toToken: usdcToken,
      referencePrices: args.referencePrices,
      feeCurrencies,
      feature: args.feature,
      acceptedLossBps: args.acceptedLossBps,
      shownCostDecides: true,
    }).catch((error) => {
      if (error && typeof error === 'object') refusedCopmIn.set(error, asked)
      // A loss offered on too few Pesos would be asked again at the real size: keep sizing
      // with the USDC the refused quote guarantees, so the offer is for the amount that pays.
      const offer = lossOffer(
        error,
        copmToken,
        usdcToken,
        new BigNumber(asked.toString()).shiftedBy(-copmToken.decimals),
        slippagePercentage
      )
      const guaranteed = offer?.receive ? toBaseUnits(offer.receive, usdcToken.decimals) : null
      if (guaranteed !== null && guaranteed < usdcOut && asked < cap) {
        const next = nextCopmIn(asked, guaranteed, usdcOut, cap)
        if (next > asked && attempt < MAX_QUOTE_ATTEMPTS - 1) {
          sizedUp = next
          return null
        }
      }
      // Even every Peso held would not pay: say so first, not a loss to accept.
      if (guaranteed !== null && guaranteed < usdcOut && asked >= cap) {
        throw new CopmSwapError('insufficient_copm', 'COPm balance does not cover the USDC')
      }
      throw error
    })
    if (!quote) {
      copmIn = sizedUp!
      continue
    }
    assertExecutableCopmQuote(quote, copmIn, usdcToken.address)
    const minOut = permit2MinOut(quote, guaranteedUsdcOut(quote, copmIn, copmToken, usdcToken))
    if (minOut >= usdcOut) {
      if (quote.permit2) {
        assertPermit2SwapRequest(quote.permit2, {
          walletAddress,
          sellTokenAddress: copmToken.address,
          amountIn: copmIn,
          minBuyAmount: minOut,
          expectedBuyAmount: expectedOut(quote),
        })
      }
      const prepared = await planTransactions(quote, args, copmIn)
      if (prepared.type !== 'possible') {
        throw new CopmSwapError(
          prepared.type === 'need-decrease-spend-amount-for-gas'
            ? 'insufficient_copm'
            : 'insufficient_gas',
          prepared.type
        )
      }
      assertPlanTransactions(quote, prepared.transactions, {
        walletAddress,
        sellTokenAddress: copmToken.address,
        copmIn,
      })
      return {
        copmIn,
        minUsdcOut: minOut,
        allowanceTarget: getAddress(quote.allowanceTarget),
        transactions: prepared.transactions,
        feeCurrency: prepared.feeCurrency,
        priceCost: quote.priceCost ?? null,
        ...(quote.permit2 && { permit2: quote.permit2 }),
      }
    }
    if (copmIn >= cap) {
      throw new CopmSwapError('insufficient_copm', 'COPm balance does not cover the USDC')
    }
    const next = nextCopmIn(copmIn, minOut, usdcOut, cap)
    if (next <= copmIn) break
    copmIn = next
  }
  throw new CopmSwapError('no_route', 'no quote covers the USDC')
}

export interface QuoteCopmToUsdcExactInArgs {
  walletAddress: string
  copmIn: bigint
  copmToken: TokenBalance
  usdcToken: TokenBalance
  feeCurrencies: TokenBalance[]
  referencePrices?: SwapReferencePrices
  slippagePercentage?: string
  // Sentry feature for quote guard refusals. Defaults to the withdraw.
  feature?: BusinessFeature
  acceptedLossBps?: number
}

export interface CopmToUsdcExactInPlan extends CopmToUsdcPlan {
  provider: string
  // USDC the route expects to deliver; minUsdcOut is what it guarantees.
  usdcOut: bigint
}

// Sells exactly `copmIn` (the amount the user typed) for USDC into the wallet.
export async function quoteCopmToUsdcExactIn(
  args: QuoteCopmToUsdcExactInArgs
): Promise<CopmToUsdcExactInPlan> {
  const { walletAddress, copmIn, copmToken, usdcToken, feeCurrencies } = args
  if (copmIn <= BigInt(0)) throw new CopmSwapError('invalid_quote', 'nothing to swap')
  if (!copmToken.address || !usdcToken.address) {
    throw new CopmSwapError('invalid_quote', 'token without address')
  }
  const quote = await fetchSwapQuoteForExecution({
    fromTokenId: copmToken.tokenId,
    toTokenId: usdcToken.tokenId,
    amount: copmIn.toString(),
    walletAddress,
    slippagePercentage: args.slippagePercentage ?? COPM_TO_USDC_SLIPPAGE_PERCENTAGE,
    fromToken: copmToken,
    toToken: usdcToken,
    referencePrices: args.referencePrices,
    feeCurrencies,
    feature: args.feature ?? 'bridgeramp',
    acceptedLossBps: args.acceptedLossBps,
    shownCostDecides: true,
  })
  assertExecutableCopmQuote(quote, copmIn, usdcToken.address)
  if (BigInt(quote.sellAmount) !== copmIn) {
    throw new CopmSwapError('invalid_quote', 'quote sells another amount')
  }
  const usdcOut = expectedOut(quote)
  let minUsdcOut = permit2MinOut(quote, guaranteedUsdcOut(quote, copmIn, copmToken, usdcToken))
  if (minUsdcOut > usdcOut) minUsdcOut = usdcOut
  if (minUsdcOut <= BigInt(0)) throw new CopmSwapError('no_route', 'quote guarantees no USDC')
  if (quote.permit2) {
    assertPermit2SwapRequest(quote.permit2, {
      walletAddress,
      sellTokenAddress: copmToken.address,
      amountIn: copmIn,
      minBuyAmount: minUsdcOut,
      expectedBuyAmount: usdcOut,
    })
  }
  const prepared = await planTransactions(quote, args, copmIn, true)
  if (prepared.type !== 'possible') {
    throw new CopmSwapError(
      prepared.type === 'need-decrease-spend-amount-for-gas'
        ? 'insufficient_copm'
        : 'insufficient_gas',
      prepared.type
    )
  }
  assertPlanTransactions(quote, prepared.transactions, {
    walletAddress,
    sellTokenAddress: copmToken.address,
    copmIn,
  })
  return {
    provider: quote.provider,
    copmIn,
    usdcOut,
    minUsdcOut,
    allowanceTarget: getAddress(quote.allowanceTarget),
    transactions: prepared.transactions,
    feeCurrency: prepared.feeCurrency,
    priceCost: quote.priceCost ?? null,
    ...(quote.permit2 && { permit2: quote.permit2 }),
  }
}

// USDC that reached the wallet in this receipt: the on-chain proof that the
// output token and the recipient were the ones asked for.
export function usdcReceivedInReceipt(
  receipt: Pick<TransactionReceipt, 'logs'>,
  usdcAddress: string,
  walletAddress: string
): bigint {
  const transfers = parseEventLogs({
    abi: erc20Abi,
    eventName: 'Transfer',
    logs: receipt.logs,
    strict: false,
  })
  return transfers.reduce((sum, log) => {
    if (log.address.toLowerCase() !== usdcAddress.toLowerCase()) return sum
    if (log.args.to?.toLowerCase() !== walletAddress.toLowerCase()) return sum
    return sum + (log.args.value ?? BigInt(0))
  }, BigInt(0))
}
