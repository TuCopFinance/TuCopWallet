import BigNumber from 'bignumber.js'
import type { SwapPriceCost } from 'src/swap/quoteGuards'
import {
  Address,
  decodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  parseEventLogs,
  TransactionReceipt,
} from 'viem'
import { lossOffer, normalizeSwapProvider } from 'src/swap/quoteGuards'
import { PERMIT2, SWAP_PROVIDER_CONTRACTS } from 'src/swap/swapContracts'
import { fetchSwapQuoteForExecution } from 'src/swap/useSwapQuote'
import { BusinessFeature } from 'src/sentry/captureBusinessError'
import { TokenBalance } from 'src/tokens/slice'
import { TransactionRequest } from 'src/viem/prepareTransactions'
import { SwapReferencePrices } from 'src/swap/referencePrices'

// COPm -> an exact amount of USDC delivered to the user's own wallet, priced
// and built by our backend (/api/swap/quote, our integrator id). Shared by
// every flow that has to hand over USDC the user does not hold yet (Pagar,
// Retirar). Only same-chain routes with prebuilt calldata are accepted.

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

type ExecutionQuote = Awaited<ReturnType<typeof fetchSwapQuoteForExecution>>

function assertExecutableCopmQuote(quote: ExecutionQuote, copmIn: bigint, usdcAddress: string) {
  // Permit2 / batchCalls routes need the Uniswap V4 saga; these calls run one
  // by one, so such a quote is never executed here, not even partly.
  if (quote.permit2 || quote.batchCalls) {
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
  if (!isAllowedCopmSwapRouter(quote.provider, quote.allowanceTarget)) {
    throw new CopmSwapError('invalid_quote', `router not allowed for ${quote.provider}`)
  }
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
    const minOut = guaranteedUsdcOut(quote, copmIn, copmToken, usdcToken)
    if (minOut >= usdcOut) {
      const prepared = quote.preparedTransactions
      if (prepared.type !== 'possible') {
        throw new CopmSwapError(
          prepared.type === 'need-decrease-spend-amount-for-gas'
            ? 'insufficient_copm'
            : 'insufficient_gas',
          prepared.type
        )
      }
      const allowanceTarget = getAddress(quote.allowanceTarget)
      assertCopmSwapTransactions(prepared.transactions, {
        walletAddress,
        sellTokenAddress: copmToken.address,
        allowanceTarget,
        copmIn,
      })
      return {
        copmIn,
        minUsdcOut: minOut,
        allowanceTarget,
        transactions: prepared.transactions,
        feeCurrency: prepared.feeCurrency,
        priceCost: quote.priceCost ?? null,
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
  const usdcOut = BigInt(
    new BigNumber(quote.swapAmount.TO).integerValue(BigNumber.ROUND_FLOOR).toFixed(0)
  )
  let minUsdcOut = guaranteedUsdcOut(quote, copmIn, copmToken, usdcToken)
  if (minUsdcOut > usdcOut) minUsdcOut = usdcOut
  if (minUsdcOut <= BigInt(0)) throw new CopmSwapError('no_route', 'quote guarantees no USDC')
  const prepared = quote.preparedTransactions
  if (prepared.type !== 'possible') {
    throw new CopmSwapError(
      prepared.type === 'need-decrease-spend-amount-for-gas'
        ? 'insufficient_copm'
        : 'insufficient_gas',
      prepared.type
    )
  }
  const allowanceTarget = getAddress(quote.allowanceTarget)
  assertCopmSwapTransactions(prepared.transactions, {
    walletAddress,
    sellTokenAddress: copmToken.address,
    allowanceTarget,
    copmIn,
  })
  return {
    provider: quote.provider,
    copmIn,
    usdcOut,
    minUsdcOut,
    allowanceTarget,
    transactions: prepared.transactions,
    feeCurrency: prepared.feeCurrency,
    priceCost: quote.priceCost ?? null,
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
