import BigNumber from 'bignumber.js'
import type { FeeShortfall } from 'src/tokens/feeMissingText'
import { useAsyncCallback } from 'react-async-hook'
import { goldPriceUsdSelector } from 'src/gold/selectors'
import { GoldSwapQuote } from 'src/gold/types'
import { useSelector } from 'src/redux/hooks'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { classifyHttpError } from 'src/sentry/classifyHttpError'
import {
  extractSquidEnvelope,
  SquidDegradationErr,
  throwTransientError,
} from 'src/swap/useSwapQuote'
import {
  guardSwapQuote,
  isSwapQuoteGuardError,
  quoteTotalLossBps,
  reportQuoteRefusal,
  SwapPriceCost,
  swapPriceCost,
  swapPriceCheck,
  SwapQuoteRequest,
} from 'src/swap/quoteGuards'
import { fetchSwapQuoteAtomic, SWAP_QUOTE_TIMEOUT_MS } from 'src/swap/swapQuoteRequest'
import {
  FetchQuoteResponse,
  SwapTransaction,
  UniswapV4BatchCall,
  UniswapV4Permit2Metadata,
} from 'src/swap/types'
import { encodeWalletBatch, readWalletCodeKind } from 'src/swap/activation/batchCall'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import {
  PreparedTransactionsResult,
  TransactionRequest,
  getEstimatedGasFee,
  prepareTransactions,
} from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { withLiveSpendBalances } from 'src/viem/feeCurrencyAtSend'
import { networkIdToNetwork } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { Address, Hex, encodeFunctionData, erc20Abi, zeroAddress } from 'viem'
import { TransactionOrigin } from 'src/analytics/types'
import { SwapReferencePrices, swapReferencePricesSelector } from 'src/swap/referencePrices'

const TAG = 'gold/useGoldQuote'

// Default slippage for gold swaps (1%)
export const DEFAULT_SLIPPAGE_PERCENTAGE = '1'

/**
 * Extract token address from token object or tokenId
 * tokenId format: "celo-mainnet:0x..." or "celo-mainnet:native"
 */
function getTokenAddress(token: TokenBalance): string | null {
  // If token has address property, use it
  if (token.address) {
    return token.address
  }

  // Try to extract from tokenId (format: "network:address")
  const parts = token.tokenId.split(':')
  if (parts.length === 2 && parts[1].startsWith('0x')) {
    return parts[1]
  }

  // Native token or invalid format
  return null
}

const API_TIMEOUT_MS = SWAP_QUOTE_TIMEOUT_MS

/**
 * Fetch with timeout wrapper
 */
async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number = API_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    })
    clearTimeout(timeoutId)
    return response
  } catch (error: any) {
    clearTimeout(timeoutId)
    if (error.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs}ms`)
    }
    throw error
  }
}

export interface GoldQuoteParams {
  fromToken: TokenBalance
  toToken: TokenBalance
  amount: BigNumber
  direction: 'buy' | 'sell' // buy = fromToken -> XAUt0, sell = XAUt0 -> toToken
  // Sent only after the person accepts the loss on the review.
  acceptedLossBps?: number
}

export interface GoldQuoteResult {
  quote: GoldSwapQuote
  preparedTransactions: PreparedTransactionsResult
}

interface BackendQuoteResult {
  transaction: SwapTransaction
  swapProvider: string
  appFeePercentageIncludedInPrice: string | undefined
  /**
   * Backend-computed upper bound on sellToken spend (backend PR #220).
   * Wallet uses it as the ERC20 approve amount instead of `sellAmount` so
   * high-slippage / cross-decimal quotes don't under-approve. Same fix
   * shipped in swap flow; mirrored here so gold buy/sell also benefits.
   */
  worstCaseSellAmount: string
  priceCost: SwapPriceCost | null
  totalLossBps: number | null
  permit2?: UniswapV4Permit2Metadata
  batchCalls?: UniswapV4BatchCall[]
}

/**
 * Fetch swap quote from the backend API (same as regular swaps)
 * The backend handles routing through Uniswap V4, Squid, or other providers
 */
async function fetchBackendQuote(
  fromToken: TokenBalance,
  toToken: TokenBalance,
  amount: BigNumber,
  walletAddress: string,
  referencePrices?: SwapReferencePrices,
  acceptedLossBps?: number
): Promise<BackendQuoteResult> {
  // Get addresses from tokens (try address property first, then extract from tokenId)
  const sellTokenAddress = getTokenAddress(fromToken)
  const buyTokenAddress = getTokenAddress(toToken)

  // Validate tokens have addresses
  if (!sellTokenAddress) {
    throw new Error(
      `fromToken (${fromToken.symbol}) is missing address. tokenId: ${fromToken.tokenId}`
    )
  }
  if (!buyTokenAddress) {
    throw new Error(`toToken (${toToken.symbol}) is missing address. tokenId: ${toToken.tokenId}`)
  }

  const amountInWei = amount.shiftedBy(fromToken.decimals)

  const params = {
    sellToken: sellTokenAddress,
    sellIsNative: (fromToken.isNative ?? false).toString(),
    sellNetworkId: fromToken.networkId,
    buyToken: buyTokenAddress,
    buyIsNative: (toToken.isNative ?? false).toString(),
    buyNetworkId: toToken.networkId,
    sellAmount: amountInWei.toFixed(0, BigNumber.ROUND_DOWN),
    userAddress: walletAddress,
    slippagePercentage: DEFAULT_SLIPPAGE_PERCENTAGE,
    ...(acceptedLossBps !== undefined && { acceptedImpactBps: String(acceptedLossBps) }),
  }

  // createSwapTransactionsFromQuote wraps batchCalls in one BatchExecutor.execute.
  const response = await fetchSwapQuoteAtomic(
    params,
    (url) => fetchWithTimeout(url, { method: 'GET' }),
    { atomicBatch: true }
  )

  if (!response.ok) {
    const errorText = await response.text()
    Logger.warn(TAG, `Backend swap quote API error: ${response.status}`)
    // Same envelope handling as the swap flow: 429/502 that carry the
    // enriched squid_unavailable / squid_rate_limited envelope throw a
    // typed SquidDegradationErr; the caller (GoldBuy screen) can extract
    // the envelope with extractSquidEnvelope and render the same banner
    // variants as SwapScreen instead of leaking raw JSON to the user.
    if (response.status === 502) reportQuoteRefusal(errorText, 'gold')
    if (response.status === 429 || response.status === 502) {
      throwTransientError(response.status, errorText)
    }
    // The body carries the backend's reason (price_impact_too_high, ...);
    // screens never render this message.
    throw new Error(`Failed to get swap quote: ${response.status}: ${errorText}`)
  }

  const responseText = await response.text()
  // eslint-disable-next-line no-console
  console.log('🟡 GOLD QUOTE RESPONSE:', responseText.substring(0, 500))

  let quote: FetchQuoteResponse
  try {
    quote = JSON.parse(responseText)
  } catch (e) {
    throw new Error(`Invalid JSON response: ${responseText.substring(0, 200)}`)
  }

  if (!quote.unvalidatedSwapTransaction) {
    const errors = (quote as any).errors || []
    // eslint-disable-next-line no-console
    console.error('🔴 GOLD QUOTE ERRORS:', JSON.stringify(errors))
    throw new Error(`No quote: ${errors[0]?.message || 'Unknown'}`)
  }

  const guardRequest: SwapQuoteRequest = {
    walletAddress,
    sellToken: sellTokenAddress,
    buyToken: buyTokenAddress,
    sellAmount: params.sellAmount,
    sellIsNative: !!fromToken.isNative,
    priceCheck: swapPriceCheck(fromToken, toToken, referencePrices),
    shownCostDecides: true,
    acceptedLossBps,
  }
  guardSwapQuote(quote, guardRequest, 'gold')

  Logger.debug(
    TAG,
    `Got backend quote from ${quote.details.swapProvider}: ${quote.unvalidatedSwapTransaction.sellAmount} -> ${quote.unvalidatedSwapTransaction.buyAmount}`
  )

  return {
    transaction: quote.unvalidatedSwapTransaction,
    swapProvider: quote.details.swapProvider,
    appFeePercentageIncludedInPrice:
      quote.unvalidatedSwapTransaction.appFeePercentageIncludedInPrice,
    worstCaseSellAmount: quote.details.worstCaseSellAmount,
    permit2: quote.details.permit2,
    batchCalls: quote.details.batchCalls,
    priceCost: swapPriceCost(quote, guardRequest),
    totalLossBps: quoteTotalLossBps(quote),
  }
}

/**
 * Fetch the best swap quote from available sources
 * Uses backend API only (backend handles routing through Squid/Uniswap internally)
 */
async function fetchSwapQuote(
  fromToken: TokenBalance,
  toToken: TokenBalance,
  amount: BigNumber,
  walletAddress: string,
  referencePrices?: SwapReferencePrices,
  acceptedLossBps?: number
): Promise<BackendQuoteResult> {
  // Use backend API only - it handles routing through multiple sources internally
  // Direct Squid calls disabled to avoid rate limiting issues
  try {
    const backendQuote = await fetchBackendQuote(
      fromToken,
      toToken,
      amount,
      walletAddress,
      referencePrices,
      acceptedLossBps
    )
    return backendQuote
  } catch (backendError: unknown) {
    // Already reported by guardSwapQuote.
    if (isSwapQuoteGuardError(backendError)) throw backendError
    // Report to Sentry with a stable business tag. Prefer the envelope's
    // error code when the backend sent one (squid_unavailable /
    // squid_rate_limited); fall back to classifyHttpError for network /
    // 5xx / parse failures. The raw body is NOT included in the thrown
    // message so the UI does not render JSON to the user (see
    // GoldBuyEnterAmount which renders quoteError.message verbatim).
    const envelope = extractSquidEnvelope(backendError)
    const errorCode = envelope?.error ?? classifyHttpError(backendError)
    captureBusinessError(backendError, {
      feature: 'gold',
      provider: 'squid',
      action: 'fetch_quote',
      errorCode,
      extra: envelope
        ? { route: envelope.route, fallback_hint: envelope.fallback_hint }
        : undefined,
    })
    // Preserve the typed error for the UI banner (SquidDegradationErr) so
    // downstream extractSquidEnvelope keeps working from outside.
    if (backendError instanceof SquidDegradationErr) {
      throw backendError
    }
    const message = backendError instanceof Error ? backendError.message : String(backendError)
    throw new Error(`No swap route available: ${message}`)
  }
}

/**
 * Create swap transactions from API response
 * Adds approval transaction if needed
 */
async function createSwapTransactionsFromQuote(
  fromToken: TokenBalance,
  swapTransaction: SwapTransaction,
  walletAddress: string,
  worstCaseSellAmount: string,
  batchCalls?: UniswapV4BatchCall[]
): Promise<{ baseTransactions: TransactionRequest[]; amountToApprove: bigint }> {
  const baseTransactions: TransactionRequest[] = []

  const { allowanceTarget, from, to, value, data, gas, estimatedGasUse } = swapTransaction

  // backend-computed worstCaseSellAmount (PR #220), in wei of sellToken.
  // Same authoritative field the swap flow uses (see useSwapQuote).
  const amountToApprove = BigInt(worstCaseSellAmount)

  // Delegated wallets: the batch is the whole execution (it carries its own
  // approve), so nothing else is added around it.
  if (batchCalls?.length) {
    // Simple7702Account and our previous executor take different calls.
    const kind = await readWalletCodeKind(
      walletAddress as Address,
      networkIdToNetwork[fromToken.networkId]
    )
    if (kind !== 'target' && kind !== 'previous') {
      throw new Error(`batch needs an activated wallet (${kind})`)
    }
    baseTransactions.push({
      from: walletAddress as Address,
      to: walletAddress as Address,
      value: BigInt(0),
      data: encodeWalletBatch(
        kind,
        batchCalls.map((c) => ({
          target: c.to as Address,
          value: BigInt(c.value || '0'),
          data: c.data as Hex,
        }))
      ),
    })
    return { baseTransactions, amountToApprove }
  }

  // Check if approval is needed for ERC-20 tokens
  if (allowanceTarget !== zeroAddress && fromToken.address) {
    const network = networkIdToNetwork[fromToken.networkId]
    const approvedAllowance = await publicClient[network].readContract({
      address: fromToken.address as Address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [walletAddress as Address, allowanceTarget as Address],
    })

    if (approvedAllowance < amountToApprove) {
      const approveData = encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [allowanceTarget as Address, amountToApprove],
      })

      baseTransactions.push({
        from: from as Address,
        to: fromToken.address as Address,
        data: approveData,
      })
    }
  }

  // Add the swap transaction from API
  // Permit2 route: the swap is built at send time.
  if (data === '0x') {
    return { baseTransactions, amountToApprove }
  }

  const swapTx: TransactionRequest & { gas: bigint } = {
    from: from as Address,
    to: to as Address,
    value: BigInt(value ?? 0),
    data: data as Hex,
    gas: BigInt(gas),
    _estimatedGasUse: estimatedGasUse != null ? BigInt(estimatedGasUse) : undefined,
  }
  baseTransactions.push(swapTx)

  return {
    baseTransactions,
    amountToApprove,
  }
}

// The amount leaves no room for the network fee in the same token; carries the
// highest amount that does.
export class GoldLowerAmountForFeeError extends Error {
  constructor(public readonly decreasedSpendAmount: BigNumber) {
    super('gold_lower_amount_for_fee')
    this.name = 'GoldLowerAmountForFeeError'
  }
}

// No fee currency can pay the network fee (or the node refused every estimate).
export class GoldNotEnoughForFeeError extends Error {
  constructor(readonly shortfall?: FeeShortfall) {
    super('gold_not_enough_for_fee')
    this.name = 'GoldNotEnoughForFeeError'
  }
}

/**
 * Hook to get gold buy/sell quotes
 * Uses the existing swap infrastructure (backend routes to Uniswap V4/Squid/etc)
 */
export function useGoldQuote() {
  const walletAddress = useSelector(walletAddressSelector)
  const goldPriceUsd = useSelector(goldPriceUsdSelector)
  const referencePrices = useSelector(swapReferencePricesSelector)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, NetworkId['celo-mainnet'])
  )

  const getQuote = useAsyncCallback(
    async (params: GoldQuoteParams): Promise<GoldQuoteResult | null> => {
      const { fromToken, toToken, amount, direction, acceptedLossBps } = params

      if (!walletAddress) {
        Logger.error(TAG, 'No wallet address found')
        return null
      }

      // Note: goldPriceUsd is used for display but not required for the swap
      // The swap quote API provides its own pricing
      if (!goldPriceUsd) {
        Logger.warn(TAG, 'Gold price not available, using swap API pricing')
      }

      if (amount.lte(0)) {
        return null
      }

      try {
        Logger.debug(
          TAG,
          `Getting ${direction} quote for ${amount.toString()} ${fromToken.symbol}`,
          {
            fromTokenId: fromToken.tokenId,
            fromAddress: fromToken.address,
            toTokenId: toToken.tokenId,
            toAddress: toToken.address,
            walletAddress,
          }
        )

        // Fetch quote from backend API (handles Uniswap V4 routing)
        const {
          transaction: swapTransaction,
          swapProvider,
          appFeePercentageIncludedInPrice,
          worstCaseSellAmount,
          permit2,
          batchCalls,
          priceCost,
          totalLossBps,
        } = await fetchSwapQuote(
          fromToken,
          toToken,
          amount,
          walletAddress,
          referencePrices,
          acceptedLossBps
        )

        // Create transactions from the quote
        const { baseTransactions, amountToApprove } = await createSwapTransactionsFromQuote(
          fromToken,
          swapTransaction,
          walletAddress,
          worstCaseSellAmount,
          batchCalls
        )

        // Determine transaction origin based on direction
        const origin: TransactionOrigin = direction === 'buy' ? 'gold-buy' : 'gold-sell'

        // Prepare transactions with fee estimation
        const live = await withLiveSpendBalances({
          network: networkIdToNetwork[fromToken.networkId],
          spendToken: fromToken,
          feeCurrencies,
          address: walletAddress as Address,
        })
        const preparedTransactions = await prepareTransactions({
          feeCurrencies: live.feeCurrencies,
          spendToken: live.spendToken,
          // Smallest units, as prepareTransactions expects. A whole-unit value
          // here made the same-token fee check and the gas cap ignore the
          // amount being spent.
          spendTokenAmount: new BigNumber(amountToApprove.toString()),
          decreasedAmountGasFeeMultiplier: 1.2,
          baseTransactions,
          throwOnSpendTokenAmountExceedsBalance: false,
          origin,
        })

        // Gas estimation failed for every eligible fee currency (usually the
        // user's balance in each candidate is below the projected gas cost,
        // or Forno rejected `eth_estimateGas` for the currency they tried to
        // pay with). Returning a fake "success" quote with estimatedGasFee=0
        // and preparedTransactions=[] would leave the confirm screen stuck on
        // "Estimando..." indefinitely (button gate rightly refuses to enable).
        // Throw an actionable error instead so the confirm screen renders a
        // user-facing message and lets them retry / pick another amount.
        if (
          preparedTransactions.type !== 'possible' ||
          (preparedTransactions.transactions.length === 0 && !permit2)
        ) {
          // `not-enough-balance-for-gas` from prepareTransactions can mean
          // TWO different things: the user truly lacks balance, OR the RPC
          // rejected `eth_estimateGas` for every candidate fee currency (a
          // common Celo Forno flakiness when the maxFee/baseFee margin gets
          // tight for CIP-64 non-native fee tokens). From here we cannot
          // distinguish the two, so surface a message that is honest about
          // both possibilities and encourages a retry.
          if (preparedTransactions.type === 'need-decrease-spend-amount-for-gas') {
            throw new GoldLowerAmountForFeeError(preparedTransactions.decreasedSpendAmount)
          }
          throw new GoldNotEnoughForFeeError(
            preparedTransactions.type === 'not-enough-balance-for-gas'
              ? preparedTransactions.shortfall
              : undefined
          )
        }

        // Calculate estimated gas fee from transactions
        let estimatedGasFeeValue = '0'
        try {
          const gasFee = getEstimatedGasFee(preparedTransactions.transactions)
          estimatedGasFeeValue = gasFee.toFixed(0)
        } catch (e) {
          Logger.warn(TAG, 'Could not calculate gas fee', e)
        }

        const quote: GoldSwapQuote = {
          fromTokenId: fromToken.tokenId,
          toTokenId: toToken.tokenId,
          fromAmount: swapTransaction.sellAmount,
          toAmount: swapTransaction.buyAmount,
          pricePerOz: goldPriceUsd?.toString() ?? '0',
          estimatedGasFee: estimatedGasFeeValue,
          estimatedGasFeeUsd: '0',
          allowanceTarget: swapTransaction.allowanceTarget,
          preparedTransactions: getSerializablePreparedTransactions(
            preparedTransactions.type === 'possible' ? preparedTransactions.transactions : []
          ),
          swapProvider,
          appFeePercentageIncludedInPrice,
          priceCost,
          acceptedLossBps,
          totalLossBps,
          ...(permit2 && !batchCalls?.length && { permit2 }),
        }

        return {
          quote,
          preparedTransactions,
        }
      } catch (error: any) {
        Logger.error(TAG, 'Failed to get gold quote', error)
        throw error
      }
    }
  )

  return {
    getQuote: getQuote.execute,
    loading: getQuote.loading,
    error: getQuote.error,
    result: getQuote.result,
    reset: getQuote.reset,
  }
}

/**
 * Calculate gold amount from fiat/crypto amount
 */
export function calculateGoldAmount(
  inputAmount: BigNumber,
  inputPriceUsd: number | null,
  goldPriceUsd: number | null
): BigNumber | null {
  if (!inputPriceUsd || !goldPriceUsd || goldPriceUsd === 0) {
    return null
  }

  const inputValueUsd = inputAmount.multipliedBy(inputPriceUsd)
  return inputValueUsd.dividedBy(goldPriceUsd)
}

/**
 * Calculate crypto/fiat amount from gold amount
 */
export function calculateFromGoldAmount(
  goldAmount: BigNumber,
  outputPriceUsd: number | null,
  goldPriceUsd: number | null
): BigNumber | null {
  if (!outputPriceUsd || !goldPriceUsd || outputPriceUsd === 0) {
    return null
  }

  const goldValueUsd = goldAmount.multipliedBy(goldPriceUsd)
  return goldValueUsd.dividedBy(outputPriceUsd)
}

export const __TESTING__ = { createSwapTransactionsFromQuote, fetchBackendQuote }
