import BigNumber from 'bignumber.js'
import { LossOffer, lossOffer, SwapPriceCost } from 'src/swap/quoteGuards'
import { isRampPriceRefusal, RampPriceRefusal, rampPriceRefusal } from 'src/bridgeramp/priceRefusal'
import { suggestedSmallerAmount } from 'src/swap/useSwapFlow'
import { useEffect, useRef, useState } from 'react'
import { Address, Hex } from 'viem'
import {
  COPM_ADDRESS_CELO,
  COPM_DECIMALS,
  MentoOracleUnavailableError,
  NoFairCopmPriceError,
  MentoQuote,
  USDC_DECIMALS,
  minAmountOut,
  quoteMentoSwap,
} from 'src/bridgeramp/mentoRouter'
import {
  BRIDGE_RAMP_QUOTE_TTL_SECONDS,
  BRIDGE_RAMP_SLIPPAGE_BPS,
  RampCall,
  StaleQuoteError,
  buildBridgeWithdrawCalls,
} from 'src/bridgeramp/swapCalls'
import {
  COPM_TO_USDC_SLIPPAGE_PERCENTAGE,
  CopmSwapError,
  CopmToUsdcExactInPlan,
  assertCopmSwapTransactions,
  assertPermit2SwapTransactions,
  isAllowedCopmSwapRouter,
  quoteCopmToUsdcExactIn,
} from 'src/swap/copmToExactUsdc'
import { useTokenInfo } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import { useSelector } from 'src/redux/hooks'
import Logger from 'src/utils/Logger'
import networkConfig, { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { SwapReferencePrices, swapReferencePricesSelector } from 'src/swap/referencePrices'

const TAG = 'bridgeramp/withdrawRoute'

const QUOTE_DEBOUNCE_MS = 400

// One price for "exactly this COPm to USDC in the user's wallet", whichever
// route gave it. Both routes deliver to the wallet; the withdraw then sends
// `minOut` on to the liquidation address.
export interface WithdrawRouteQuote {
  route: 'backend' | 'mento'
  amountIn: bigint
  amountOut: bigint
  // The USDC the swap guarantees, and the amount the transfer sends.
  minOut: bigint
  amountInWhole: BigNumber
  amountOutWhole: BigNumber
  copPerUsd: BigNumber
  quotedAt: number
  backend?: CopmToUsdcExactInPlan
  mento?: MentoQuote
  // What the price costs; only the backend route measures it.
  priceCost: SwapPriceCost | null
}

export interface WithdrawRouteTokens {
  copmToken: TokenBalance
  usdcToken: TokenBalance
  feeCurrencies: TokenBalance[]
  referencePrices?: SwapReferencePrices
}

function fromBackend(plan: CopmToUsdcExactInPlan, quotedAt: number): WithdrawRouteQuote {
  const amountInWhole = new BigNumber(plan.copmIn.toString()).shiftedBy(-COPM_DECIMALS)
  const amountOutWhole = new BigNumber(plan.usdcOut.toString()).shiftedBy(-USDC_DECIMALS)
  return {
    route: 'backend',
    amountIn: plan.copmIn,
    amountOut: plan.usdcOut,
    minOut: plan.minUsdcOut,
    amountInWhole,
    amountOutWhole,
    copPerUsd: amountInWhole.dividedBy(amountOutWhole),
    quotedAt,
    backend: plan,
    priceCost: plan.priceCost ?? null,
  }
}

function fromMento(quote: MentoQuote): WithdrawRouteQuote {
  return {
    route: 'mento',
    amountIn: quote.amountIn,
    amountOut: quote.amountOut,
    minOut: minAmountOut(quote, BRIDGE_RAMP_SLIPPAGE_BPS),
    amountInWhole: quote.amountInWhole,
    amountOutWhole: quote.amountOutWhole,
    copPerUsd: quote.copPerUsd,
    quotedAt: quote.quotedAt,
    mento: quote,
    priceCost: null,
  }
}

// The route with our fee first; the on-chain market only when that one gives
// no usable quote. Throws MentoOracleUnavailableError when both are out, so
// nothing can be signed.
export async function quoteWithdrawRoute(
  walletAddress: Address,
  copmIn: bigint,
  tokens: WithdrawRouteTokens | null,
  acceptedLossBps?: number
): Promise<WithdrawRouteQuote> {
  try {
    if (!tokens) throw new Error('tokens not loaded')
    const quotedAt = Math.floor(Date.now() / 1000)
    return fromBackend(
      await quoteCopmToUsdcExactIn({ walletAddress, copmIn, ...tokens, acceptedLossBps }),
      quotedAt
    )
  } catch (error) {
    if (isRampPriceRefusal(error)) throw new NoFairCopmPriceError(error)
    Logger.warn(TAG, 'primary route unavailable, trying the fallback', error)
  }
  return fromMento(await quoteMentoSwap('copmToUsdc', copmIn))
}

// [approve?, swap] for the quote, checked again here before pricing.
export function buildWithdrawRouteCalls(
  quote: WithdrawRouteQuote,
  user: Address,
  now: number = Math.floor(Date.now() / 1000)
): RampCall[] {
  if (quote.route === 'mento' && quote.mento) {
    return buildBridgeWithdrawCalls({ quote: quote.mento, user, now })
  }
  if (quote.route === 'backend' && quote.backend) {
    if (now - quote.quotedAt > BRIDGE_RAMP_QUOTE_TTL_SECONDS) throw new StaleQuoteError()
    const plan = quote.backend
    if (plan.permit2) {
      // The router call is built by the signing saga after the signature.
      assertPermit2SwapTransactions(plan.transactions, {
        walletAddress: user,
        sellTokenAddress: COPM_ADDRESS_CELO,
        amountIn: quote.amountIn,
        built: false,
      })
    } else {
      if (!isAllowedCopmSwapRouter(plan.provider, plan.allowanceTarget)) {
        throw new Error(`router not allowed for ${plan.provider}`)
      }
      assertCopmSwapTransactions(plan.transactions, {
        walletAddress: user,
        sellTokenAddress: COPM_ADDRESS_CELO,
        allowanceTarget: plan.allowanceTarget,
        copmIn: quote.amountIn,
      })
    }
    return plan.transactions.map((tx) => ({
      to: tx.to as Address,
      data: tx.data as Hex,
      value: tx.value ? BigInt(tx.value) : BigInt(0),
    }))
  }
  throw new Error('withdraw route quote is incomplete')
}

export function useWithdrawRouteTokens(): WithdrawRouteTokens | null {
  const copmToken = useTokenInfo(COPM_TOKEN_ID_MAINNET)
  const usdcToken = useTokenInfo(networkConfig.usdcTokenId)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )
  const referencePrices = useSelector(swapReferencePricesSelector)
  if (!copmToken || !usdcToken) return null
  return { copmToken, usdcToken, feeCurrencies, referencePrices }
}

export type WithdrawRouteState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; quote: WithdrawRouteQuote }
  | { state: 'oracle-unavailable' }
  // Refused for its price: the screen says why (too large, loss too large).
  // With an offer the person may accept the loss (5-15%) and ask again.
  | {
      state: 'price-refused'
      refusal: RampPriceRefusal
      maxAmount: BigNumber | null
      offer: LossOffer | null
    }
  | { state: 'error' }

// Live withdraw price for `amountIn` COPm, refreshed every `refreshMs` so the
// calls on screen never outlive the execution TTL. Bumping `retryKey` asks
// again right away.
export function useWithdrawRoute(
  walletAddress: string | null,
  amountIn: bigint | null,
  tokens: WithdrawRouteTokens | null,
  refreshMs: number = 60_000,
  retryKey: number = 0,
  acceptedLossBps?: number
): WithdrawRouteState {
  const [routeState, setRouteState] = useState<WithdrawRouteState>({ state: 'idle' })
  const amountKey = amountIn === null ? null : amountIn.toString()
  // Balances tick often; the latest ones are read at quote time instead of
  // re-quoting on every change.
  const tokensRef = useRef(tokens)
  tokensRef.current = tokens
  const tokensReady = !!tokens

  useEffect(() => {
    if (amountKey === null || !walletAddress) {
      setRouteState({ state: 'idle' })
      return
    }
    let cancelled = false
    let refresh: ReturnType<typeof setInterval> | undefined

    const fetchQuote = () => {
      quoteWithdrawRoute(
        walletAddress as Address,
        BigInt(amountKey),
        tokensRef.current,
        acceptedLossBps
      )
        .then((quote) => {
          if (!cancelled) setRouteState({ state: 'ready', quote })
        })
        .catch((error) => {
          if (cancelled) return
          const refusal =
            error instanceof NoFairCopmPriceError ? rampPriceRefusal(error.refusal) : null
          if (refusal) {
            const cause = (error as NoFairCopmPriceError).refusal
            const amountWhole = new BigNumber(amountKey).shiftedBy(-COPM_DECIMALS)
            setRouteState({
              state: 'price-refused',
              refusal,
              maxAmount: suggestedSmallerAmount(
                cause,
                { tokenId: networkConfig.copmTokenId, decimals: COPM_DECIMALS },
                amountWhole
              ),
              offer: lossOffer(
                cause,
                tokensRef.current?.copmToken,
                tokensRef.current?.usdcToken,
                amountWhole,
                COPM_TO_USDC_SLIPPAGE_PERCENTAGE
              ),
            })
            return
          }
          if (error instanceof MentoOracleUnavailableError) {
            setRouteState({ state: 'oracle-unavailable' })
            return
          }
          Logger.warn(TAG, 'quote failed', error)
          setRouteState({ state: 'error' })
        })
    }

    setRouteState({ state: 'loading' })
    const timer = setTimeout(() => {
      fetchQuote()
      refresh = setInterval(fetchQuote, refreshMs)
    }, QUOTE_DEBOUNCE_MS)

    return () => {
      cancelled = true
      clearTimeout(timer)
      if (refresh) clearInterval(refresh)
    }
  }, [amountKey, walletAddress, refreshMs, retryKey, tokensReady, acceptedLossBps])

  return routeState
}

// Whether the primary route prices `copmIn` right now (true / false), or null while it is
// asked or when it cannot be asked. Entry screens use it so a closed on-chain market does not
// hide a withdraw the primary route can still do. Bumping `retryKey` asks again.
export function usePrimaryWithdrawRoute(
  walletAddress: string | null,
  copmIn: bigint | null,
  tokens: WithdrawRouteTokens | null,
  enabled: boolean,
  retryKey: number = 0
): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null)
  const amountKey = copmIn === null ? null : copmIn.toString()
  const tokensRef = useRef(tokens)
  tokensRef.current = tokens
  const tokensReady = !!tokens

  useEffect(() => {
    setAvailable(null)
    if (!enabled || amountKey === null || !walletAddress || !tokensRef.current) return
    let cancelled = false
    quoteCopmToUsdcExactIn({
      walletAddress: walletAddress as Address,
      copmIn: BigInt(amountKey),
      ...tokensRef.current,
    })
      .then(() => {
        if (!cancelled) setAvailable(true)
      })
      .catch((error) => {
        // A balance shortfall means the route priced it: the amount step tells the user why.
        // A loss the person may accept also means it priced it.
        const offered =
          !!tokensRef.current &&
          !!lossOffer(
            error,
            tokensRef.current.copmToken,
            tokensRef.current.usdcToken,
            new BigNumber(amountKey).shiftedBy(-COPM_DECIMALS),
            COPM_TO_USDC_SLIPPAGE_PERCENTAGE
          )
        const priced =
          offered ||
          (error instanceof CopmSwapError &&
            (error.code === 'insufficient_copm' || error.code === 'insufficient_gas'))
        if (!priced) Logger.warn(TAG, 'primary route unavailable for the entry check', error)
        if (!cancelled) setAvailable(priced)
      })
    return () => {
      cancelled = true
    }
  }, [enabled, amountKey, walletAddress, tokensReady, retryKey])

  return available
}
