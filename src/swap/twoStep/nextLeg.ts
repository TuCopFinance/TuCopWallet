import BigNumber from 'bignumber.js'
import {
  SwapQuoteGuardError,
  SwapQuoteRequest,
  assertCombinedPriceSafe,
  assertSwapQuoteSafe,
  isLossNeedsAcceptanceError,
  isSwapQuoteGuardError,
  swapBusinessProvider,
} from 'src/swap/quoteGuards'
import { canSendAcceptedLoss } from 'src/swap/swapQuoteRequest'
import { FetchQuoteResponse } from 'src/swap/types'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import networkConfig from 'src/web3/networkConfig'

// What the backend sends for the USDT to COPm step after a two-step answer.
// Amounts are base-unit integer strings.
export interface NextLegDetails {
  sellToken: string
  buyToken: string
  expected_sell_amount: string
  expected_buy_amount: string
  guaranteed_buy_amount: string
  fee_percentage: string
  max_sell_amount: string
  token: string
  expires_at: string
}

const TWO_STEP_SELL_TOKEN_IDS = () =>
  new Set([networkConfig.usdcTokenId, networkConfig.usdmTokenId, networkConfig.xaut0TokenId])

const addressOf = (tokenId: string) => (tokenId.split(':')[1] ?? '').toLowerCase()

// Asked only from Cambiar (Vender Oro never asks it) for an exact sell amount, and only
// of the VPS backend: the store app's backend answers 400 to the parameter.
export function canAskTwoStep(fromTokenId: string | undefined, toTokenId: string | undefined) {
  return (
    !!fromTokenId &&
    toTokenId === networkConfig.copmTokenId &&
    TWO_STEP_SELL_TOKEN_IDS().has(fromTokenId) &&
    canSendAcceptedLoss()
  )
}

export function readNextLeg(quote: FetchQuoteResponse): NextLegDetails | null {
  const leg = (quote.details as Record<string, unknown> | undefined)?.next_leg
  return leg && typeof leg === 'object' ? (leg as NextLegDetails) : null
}

const positiveInteger = (value: unknown) =>
  typeof value === 'string' && /^[0-9]+$/.test(value) && BigInt(value) > BigInt(0)

function refuseLeg(provider: string): never {
  throw new SwapQuoteGuardError('price_too_far', provider, 'step 1 leg')
}

function refuse(provider: string, detail: string): never {
  throw new SwapQuoteGuardError('price_unverifiable', provider, detail)
}

// The step-1 leg is checked as the swap it is (to USDT), and the whole
// purchase is checked on what step 2 promises, against the same limits as a
// direct swap. next_leg must only describe step 2: it never carries a call.
export function assertTwoStepQuoteSafe(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  now = Date.now()
) {
  const provider = quote.details?.swapProvider ?? 'unknown'
  const leg = readNextLeg(quote)
  if (!leg) refuse(provider, 'no next leg')
  const usdt = addressOf(networkConfig.usdtTokenId)
  const copm = addressOf(networkConfig.copmTokenId)
  const tx = quote.unvalidatedSwapTransaction
  if ((tx.buyTokenAddress ?? '').toLowerCase() !== usdt) refuse(provider, 'step 1 not to USDT')
  if (request.buyToken.toLowerCase() !== copm) refuse(provider, 'not a Pesos purchase')
  if ((leg.sellToken ?? '').toLowerCase() !== usdt || (leg.buyToken ?? '').toLowerCase() !== copm) {
    refuse(provider, 'next leg tokens')
  }
  const keys = Object.keys(leg).map((k) => k.toLowerCase())
  if (keys.some((k) => /calldata|data|target|spender|to$|allowance|call/.test(k))) {
    refuse(provider, 'next leg call')
  }
  for (const amount of [
    leg.expected_sell_amount,
    leg.expected_buy_amount,
    leg.guaranteed_buy_amount,
    leg.max_sell_amount,
  ]) {
    if (!positiveInteger(amount)) refuse(provider, 'next leg amount')
  }
  const step1Guaranteed = quote.details.guaranteedBuyAmount
  if (!positiveInteger(step1Guaranteed)) refuse(provider, 'no minimum')
  if (BigInt(leg.max_sell_amount) < BigInt(step1Guaranteed as string)) {
    refuse(provider, 'max sell under minimum')
  }
  const expires = Date.parse(leg.expires_at)
  if (!Number.isFinite(expires) || expires <= now) refuse(provider, 'next leg expired')
  if (typeof leg.token !== 'string' || !leg.token) refuse(provider, 'no token')

  assertCombinedPriceSafe(combinedQuote(quote, leg), request)
  try {
    return assertSwapQuoteSafe(quote, { ...request, buyToken: usdt })
  } catch (error) {
    if (isLossNeedsAcceptanceError(error)) refuseLeg(provider)
    throw error
  }
}

// The purchase as one swap: what is sold in step 1 for what step 2 delivers,
// our fee from step 2. Used for the combined limits and the cost row.
export function combinedQuote(quote: FetchQuoteResponse, leg: NextLegDetails): FetchQuoteResponse {
  const impactBps = Number(quote.details.price_impact?.impact_bps)
  return {
    ...quote,
    unvalidatedSwapTransaction: {
      ...quote.unvalidatedSwapTransaction,
      buyAmount: leg.expected_buy_amount,
      buyTokenAddress: leg.buyToken,
      appFeePercentageIncludedInPrice: leg.fee_percentage,
      estimatedPriceImpact: Number.isFinite(impactBps)
        ? new BigNumber(impactBps).div(100).toFixed()
        : quote.unvalidatedSwapTransaction.estimatedPriceImpact,
    },
    details: {
      ...quote.details,
      guaranteedBuyAmount: leg.guaranteed_buy_amount,
      fee: undefined,
    },
  }
}

export function guardTwoStepQuote(
  quote: FetchQuoteResponse,
  request: SwapQuoteRequest,
  feature: 'swap' | 'gold'
) {
  try {
    return assertTwoStepQuoteSafe(quote, request)
  } catch (error) {
    if (isSwapQuoteGuardError(error)) {
      captureBusinessError(error, {
        feature,
        provider: swapBusinessProvider(error.provider),
        action: 'two_step',
        errorCode: error.reason === 'price_unverifiable' ? 'next_leg_invalid' : error.reason,
      })
    }
    throw error
  }
}
