import BigNumber from 'bignumber.js'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { TransactionEvents } from 'src/analytics/Events'
import { TransactionOrigin } from 'src/analytics/types'
import { STATIC_GAS_PADDING } from 'src/config'
import { addFeeCurrencyBreadcrumb } from 'src/sentry/breadcrumbs'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  NativeTokenBalance,
  TokenBalance,
  TokenBalanceWithAddress,
  TokenBalances,
} from 'src/tokens/slice'
import { getTokenId } from 'src/tokens/utils'
import { NetworkId } from 'src/transactions/types'
import Logger from 'src/utils/Logger'
import { appPublicClient, publicClient } from 'src/viem'
import { estimateFeesPerGas } from 'src/viem/estimateFeesPerGas'
import { networkIdToNetwork } from 'src/web3/networkConfig'
import {
  Address,
  Client,
  EstimateGasExecutionError,
  ExecutionRevertedError,
  InsufficientFundsError,
  InvalidInputRpcError,
  TransactionRequestEIP1559,
  encodeFunctionData,
  erc20Abi,
} from 'viem'
import { estimateGas } from 'viem/actions'
import { TransactionRequestCIP64 } from 'viem/chains'

const TAG = 'viem/prepareTransactions'

// Supported transaction types
export type TransactionRequest = (TransactionRequestCIP64 | TransactionRequestEIP1559) & {
  // Custom fields needed for showing the user the estimated gas fee
  // underscored to denote that they are not part of the TransactionRequest fields from viem
  // and only intended for internal use
  _estimatedGasUse?: bigint
  _baseFeePerGas?: bigint
  // Gas the caller supplied before the non-native padding and buffer were
  // added. Lets a send-time reprice rebuild the limit without compounding.
  _nativeGas?: bigint
}

// Extra buffer when the shortcut pre-supplied `gas` and we are paying with a
// non-native fee currency (CIP-64). The hooks API cannot know the exact
// CIP-64 overhead nor real-world state variance, and STATIC_GAS_PADDING
// alone (~50k) has been observed to leave complex calls (Neeru deposit
// 2026-07-14) inches from the limit and OOG. This adds 25% of the
// shortcut's own gas on top so calls with pre-set gas retain a real
// safety margin. Wallet-estimated txs get Forno's binary-search LIMIT and
// are unaffected.
export const SHORTCUT_NON_NATIVE_BUFFER_BPS = BigInt(2500)

export interface PreparedTransactionsPossible {
  type: 'possible'
  transactions: TransactionRequest[]
  feeCurrency: TokenBalance
}

interface PreparedTransactionsNeedDecreaseSpendAmountForGas {
  type: 'need-decrease-spend-amount-for-gas'
  feeCurrency: TokenBalance
  maxGasFeeInDecimal: BigNumber
  estimatedGasFeeInDecimal: BigNumber
  decreasedSpendAmount: BigNumber
}

export interface PreparedTransactionsNotEnoughBalanceForGas {
  type: 'not-enough-balance-for-gas'
  feeCurrencies: TokenBalance[]
  // Display only: the smallest top-up (in that token) that would cover the
  // max network fee, among non-native fee currencies the user already holds.
  shortfall?: { feeCurrency: TokenBalance; amount: BigNumber }
}

export type PreparedTransactionsResult =
  | PreparedTransactionsPossible
  | PreparedTransactionsNeedDecreaseSpendAmountForGas
  | PreparedTransactionsNotEnoughBalanceForGas

export function getMaxGasFee(txs: TransactionRequest[]): BigNumber {
  let maxGasFee = BigInt(0)
  for (const tx of txs) {
    if (!tx.gas || !tx.maxFeePerGas) {
      throw new Error('Missing gas or maxFeePerGas')
    }
    maxGasFee += BigInt(tx.gas) * BigInt(tx.maxFeePerGas)
  }
  return new BigNumber(maxGasFee.toString())
}

export function getEstimatedGasFee(txs: TransactionRequest[]): BigNumber {
  let estimatedGasFee = BigInt(0)
  for (const tx of txs) {
    // Use _estimatedGasUse if available, otherwise use gas
    const estimatedGas = tx._estimatedGasUse ?? tx.gas
    if (!estimatedGas) {
      throw new Error('Missing _estimatedGasUse or gas')
    }
    if (!tx._baseFeePerGas || !tx.maxFeePerGas) {
      throw new Error('Missing _baseFeePerGas or maxFeePerGas')
    }
    const expectedFeePerGas = tx._baseFeePerGas + (tx.maxPriorityFeePerGas ?? BigInt(0))
    estimatedGasFee +=
      estimatedGas * (expectedFeePerGas < tx.maxFeePerGas ? expectedFeePerGas : tx.maxFeePerGas)
  }
  return new BigNumber(estimatedGasFee.toString())
}

function smallestFeeShortfall(
  gasFees: Array<{ feeCurrency: TokenBalance; maxGasFeeInDecimal: BigNumber }>,
  spendToken: TokenBalance | undefined
): { feeCurrency: TokenBalance; amount: BigNumber } | undefined {
  let best: { feeCurrency: TokenBalance; amount: BigNumber; usd: BigNumber } | undefined
  for (const { feeCurrency, maxGasFeeInDecimal } of gasFees) {
    if (feeCurrency.isNative || feeCurrency.tokenId === spendToken?.tokenId) continue
    if (!feeCurrency.priceUsd) continue
    const amount = maxGasFeeInDecimal.minus(feeCurrency.balance)
    if (!amount.gt(0)) continue
    const usd = amount.times(feeCurrency.priceUsd)
    if (!best || usd.lt(best.usd)) best = { feeCurrency, amount, usd }
  }
  return best && { feeCurrency: best.feeCurrency, amount: best.amount }
}

export function getFeeCurrencyAddress(feeCurrency: TokenBalance): Address | undefined {
  if (feeCurrency.isNative) {
    // No address for native currency
    return undefined
  }

  // Adapter takes precedence: when a token exposes a fee-currency adapter,
  // that adapter is what FeeCurrencyDirectory registers on chain. Passing
  // the raw token address to eth_gasPrice fails with "unregistered
  // fee-currency address" for tokens whose native ERC-20 is not itself in
  // the directory (USDC pattern on Celo mainnet: only the adapter
  // 0x2f25deb3... is registered, not the token 0xceba9300...). Since the
  // TuCop backend catalog started sending `isFeeCurrency: true` alongside
  // `feeCurrencyAdapterAddress` for the same token, this branch must run
  // before the direct-fee-currency branch below.
  if (feeCurrency.feeCurrencyAdapterAddress) {
    return feeCurrency.feeCurrencyAdapterAddress
  }

  // Direct fee currency (registered at the token address, no adapter needed).
  if (feeCurrency.isFeeCurrency) {
    if (!feeCurrency.address) {
      // This should never happen
      throw new Error(`Fee currency address is missing for fee currency ${feeCurrency.tokenId}`)
    }
    return feeCurrency.address as Address
  }

  // This should never happen
  throw new Error(
    `Unable to determine fee currency address for fee currency ${feeCurrency.tokenId}`
  )
}

/**
 * Try estimating gas for a transaction
 *
 * Returns null if execution reverts due to insufficient funds or transfer value exceeds balance of sender. This means
 *   checks comparing the user's balance to send/swap amounts need to be done somewhere else to be able to give
 *   coherent error messages to the user when they lack the funds to perform a transaction.
 *
 * Throws other kinds of errors (e.g. if execution is reverted for some other reason)
 *
 * @param client
 * @param baseTransaction
 * @param maxFeePerGas
 * @param feeCurrencySymbol
 * @param feeCurrencyAddress
 * @param maxPriorityFeePerGas
 */
export async function tryEstimateTransaction({
  client,
  baseTransaction,
  maxFeePerGas,
  maxPriorityFeePerGas,
  baseFeePerGas,
  feeCurrencySymbol,
  feeCurrencyAddress,
  gasCap,
}: {
  client: Client
  baseTransaction: TransactionRequest
  maxFeePerGas: bigint
  maxPriorityFeePerGas?: bigint
  baseFeePerGas: bigint
  feeCurrencySymbol: string
  feeCurrencyAddress?: Address
  gasCap?: bigint
}) {
  const tx = {
    ...baseTransaction,
    maxFeePerGas,
    maxPriorityFeePerGas,
    // Don't include the feeCurrency field if not present.
    // See https://github.com/wagmi-dev/viem/blob/e0149711da5894ac5f0719414b4ecc06ccaecb7b/src/chains/celo/serializers.ts#L164-L168
    ...(feeCurrencyAddress && { feeCurrency: feeCurrencyAddress }),
  }

  // TODO maybe cache this? and add static padding when using non-native fee currency
  try {
    tx.gas = await estimateGas(client, {
      ...(tx as any), // TODO: fix type, probably related to the generic client type
      ...(gasCap !== undefined && { gas: gasCap }),
      account: tx.from,
    })
    tx._baseFeePerGas = baseFeePerGas
    // Celo's eth_estimateGas returns a conservative gas LIMIT (the maximum the
    // tx could consume), produced via a binary search. In practice the gas
    // USED on-chain for swaps + CIP-64 txs is ~55-65% of that limit (verified
    // via tx 0xd29dc1d8... and 0xb7aa617c... receipts). Without an explicit
    // _estimatedGasUse, the wallet's getEstimatedGasFee() falls back to
    // `tx.gas` (the LIMIT), which makes the displayed "Tarifa de red estimada"
    // basically equal to "Tarifa máxima de red" — both 2x the real cost.
    //
    // Setting _estimatedGasUse to ~60% of the limit aligns the displayed
    // estimate with the real on-chain cost while keeping getMaxGasFee()
    // (which uses tx.gas) as a true upper bound. The user is never charged
    // more than the max, so this is a UI-only improvement.
    const REALISTIC_GAS_USED_RATIO = BigInt(60) // 60% of limit
    tx._estimatedGasUse = (tx.gas * REALISTIC_GAS_USED_RATIO) / BigInt(100)
    Logger.info(TAG, `estimateGas results`, {
      feeCurrency: tx.feeCurrency,
      gas: tx.gas,
      _estimatedGasUse: tx._estimatedGasUse,
      maxFeePerGas,
      maxPriorityFeePerGas,
      baseFeePerGas,
    })
  } catch (e) {
    // "Recoverable" here means: estimation failed for a reason we can
    // handle by either substituting a hardcoded gas fallback (for well-
    // known ERC-20 selectors below) or by returning null and letting the
    // fee-currency cascade in tryEstimateTransactions try the next
    // candidate. The alternative is `throw e` which bubbles up and
    // presents to the user as an unclassified failure with a hung UI.
    //
    // Historically only "insufficient funds"-shaped errors were treated
    // as recoverable. That class widened in practice:
    //
    //   1. InsufficientFundsError                                         (canonical)
    //   2. ExecutionRevertedError with contract-emitted balance regex     (ERC-20)
    //   3. InvalidInputRpcError with "gas required exceeds allowance"     (op-geth)
    //   4. InvalidInputRpcError with "Missing or invalid parameters"      (op-reth, catch-all -32602)
    //
    // (4) is the op-reth wording for the same class op-geth surfaced as
    // (3), plus for stricter CIP-64 fee-currency validation that op-reth
    // added in the 2026-07-22 Celo mainnet migration. Rather than track
    // every future wording variant with a regex, treat ALL
    // InvalidInputRpcError sub-causes as recoverable. False positives are
    // safe (they retry with the next fee currency or use the hardcoded
    // ERC-20 fallback); false negatives (missing a valid recoverable
    // shape) crash the flow, which is much worse.
    //
    // Observability: the return-null branch always emits a Logger.warn,
    // and captureBusinessError fires in the downstream saga catches, so
    // spikes in this fallback are still visible on Sentry.
    // Detect ERC-20 approve/transfer FIRST because these have deterministic
    // gas cost (~45-65k) and can safely use a fallback regardless of the
    // specific estimateGas error the node returned. Op-reth returns bare
    // "execution reverted" for a broader class of scenarios than the regex
    // match below covers (observed 2026-08-28: user with 0.024 CELO trying
    // to approve USDC to Squid router; estimateGas rejected because
    // gasLimit × maxFeePerGas exceeded native balance, error surfaced as
    // ExecutionRevertedError with details "execution reverted" - no match
    // to any specific pattern). Without this widened branch, the whole
    // multi-swap leg fails at fetchSwapQuoteForExecution and the saga
    // bails, losing the subsequent legs.
    const dataHex = tx.data as string | undefined
    const selector = dataHex ? dataHex.slice(0, 10).toLowerCase() : ''
    // ERC-20 transfer(address,uint256): typically 50-65k gas.
    const isERC20Transfer = selector === '0xa9059cbb'
    // ERC-20 approve(address,uint256): typically 45-55k gas.
    const isERC20Approve = selector === '0x095ea7b3'
    const isKnownERC20Op = isERC20Transfer || isERC20Approve

    const isRecoverableEstimationError =
      e instanceof EstimateGasExecutionError &&
      (e.cause instanceof InsufficientFundsError ||
        (e.cause instanceof ExecutionRevertedError &&
          (/transfer value exceeded balance of sender/.test(e.cause.details) ||
            /transfer amount exceeds balance/.test(e.cause.details))) ||
        e.cause instanceof InvalidInputRpcError ||
        // Widened 2026-08-28: any estimateGas error on a deterministic-cost
        // ERC-20 op is recoverable via the hardcoded fallback below, so we
        // do not need to enumerate every possible cause / message wording.
        isKnownERC20Op)

    if (isRecoverableEstimationError) {
      if (isERC20Transfer || isERC20Approve) {
        const fallbackGas = BigInt(65000) + BigInt(feeCurrencyAddress ? STATIC_GAS_PADDING : 0)
        Logger.warn(
          TAG,
          `Using fallback gas estimate for ERC20 ${
            isERC20Transfer ? 'transfer' : 'approve'
          } with feeCurrency ${feeCurrencySymbol}`,
          {
            fallbackGas: fallbackGas.toString(),
            txValue: tx.value?.toString(),
            feeCurrency: tx.feeCurrency,
            from: tx.from,
            to: tx.to,
          }
        )
        tx.gas = fallbackGas
        tx._estimatedGasUse = fallbackGas
        tx._baseFeePerGas = baseFeePerGas
        return tx
      }

      // For non-ERC20 transactions, return null to try next fee currency
      Logger.warn(TAG, `Couldn't estimate gas with feeCurrency ${feeCurrencySymbol}`, {
        error: e,
        txValue: tx.value?.toString(),
        txData: tx.data?.toString().substring(0, 100),
        feeCurrency: tx.feeCurrency,
        from: tx.from,
        to: tx.to,
      })
      return null
    }
    throw e
  }

  return tx
}

/**
 * Highest gas limit whose fee (gas * maxFeePerGas) still leaves `reservedAmount`
 * of the fee currency untouched, in the fee currency's smallest units.
 *
 * Celo nodes cap eth_estimateGas by `feeCurrencyBalance / maxFeePerGas` and
 * debit that whole fee before running the call. When the call itself spends the
 * fee currency (selling almost all pesos while paying the fee in pesos), the
 * pre-debit leaves too little for the transfer and estimation reverts.
 */
export function getGasCapForReservedAmount({
  feeCurrency,
  feeCurrencyAddress,
  reservedAmount,
  maxFeePerGas,
}: {
  feeCurrency: TokenBalance
  feeCurrencyAddress?: Address
  reservedAmount: BigNumber
  maxFeePerGas: bigint
}): bigint {
  const feeDecimals =
    feeCurrencyAddress &&
    feeCurrencyAddress === feeCurrency.feeCurrencyAdapterAddress &&
    feeCurrency.feeCurrencyAdapterDecimals !== undefined
      ? feeCurrency.feeCurrencyAdapterDecimals
      : feeCurrency.decimals
  const available = feeCurrency.balance
    .minus(reservedAmount.shiftedBy(-feeCurrency.decimals))
    .shiftedBy(feeDecimals)
    .integerValue(BigNumber.ROUND_FLOOR)
  if (available.isLessThanOrEqualTo(0) || maxFeePerGas <= BigInt(0)) {
    return BigInt(0)
  }
  return BigInt(available.toFixed(0)) / maxFeePerGas
}

// Gas assumed for a call that spends the fee currency when the node cannot
// estimate it because the amount leaves no room for the fee. It is only used
// to size the fee so prepareTransactions can offer a lower amount; the
// same-token balance check always rejects it for signing.
const SAME_TOKEN_FALLBACK_GAS = BigInt(1_000_000)

export async function tryEstimateTransactions(
  baseTransactions: TransactionRequest[],
  feeCurrency: TokenBalance,
  useAppTransport: boolean = false,
  // Amount of the fee currency (smallest units) the transactions themselves
  // spend. Set only when the spend token is the fee currency.
  reservedFeeCurrencyAmount?: BigNumber
) {
  const transactions: TransactionRequest[] = []

  const network = networkIdToNetwork[feeCurrency.networkId]

  if (useAppTransport && !(network in appPublicClient)) {
    throw new Error(`App transport not available for network ${network}`)
  }

  const client = useAppTransport
    ? appPublicClient[network as keyof typeof appPublicClient]
    : publicClient[network]
  const feeCurrencyAddress = getFeeCurrencyAddress(feeCurrency)
  const { maxFeePerGas, maxPriorityFeePerGas, baseFeePerGas } = await estimateFeesPerGas(
    client,
    feeCurrencyAddress
  )

  // ERC-20 `approve(address,uint256)` selector.
  const APPROVE_SELECTOR = '0x095ea7b3'
  // Fallback gas for non-ERC20-transfer txs that follow an approve in the same
  // batch. Multi-tx flows (approve -> deposit / withdraw / etc.) fail
  // `eth_estimateGas` on the second tx because the simulator runs against
  // LATEST state where the approve has not yet executed, and the callee's
  // `transferFrom` reverts with `insufficient allowance`. We already fall
  // back for plain ERC-20 transfers (line 209), but complex integrations
  // (Neeru deposit, Allbridge deposit, etc.) hit the same class of revert.
  // Use a conservative-but-realistic default so those flows are priced and
  // not silently classified as `not-enough-balance-for-gas`. On-chain the
  // wallet still respects any smaller gas the RPC would have set for the
  // actual submission, so this is not an over-charge risk.
  const POST_APPROVE_FALLBACK_GAS = BigInt(300_000)

  let gasCap: bigint | undefined
  if (reservedFeeCurrencyAmount && reservedFeeCurrencyAmount.isGreaterThan(0)) {
    gasCap = getGasCapForReservedAmount({
      feeCurrency,
      feeCurrencyAddress,
      reservedAmount: reservedFeeCurrencyAmount,
      maxFeePerGas,
    })
  }
  const gasCapTooSmall = gasCap !== undefined && gasCap <= BigInt(0)

  for (let i = 0; i < baseTransactions.length; i++) {
    const baseTx = baseTransactions[i]
    if (baseTx.gas) {
      // We have an estimate of gas already and don't want to recalculate it
      // e.g. if this is a swap transaction that depends on an approval transaction that hasn't been submitted yet, so simulation would fail
      const staticPadding = BigInt(feeCurrency.isNative ? 0 : STATIC_GAS_PADDING)
      const shortcutBuffer = feeCurrency.isNative
        ? BigInt(0)
        : (baseTx.gas * SHORTCUT_NON_NATIVE_BUFFER_BPS) / BigInt(10_000)
      transactions.push({
        ...baseTx,
        maxFeePerGas,
        maxPriorityFeePerGas,
        // Don't include the feeCurrency field if not present.
        // See https://github.com/wagmi-dev/viem/blob/e0149711da5894ac5f0719414b4ecc06ccaecb7b/src/chains/celo/serializers.ts#L164-L168
        ...(feeCurrencyAddress && { feeCurrency: feeCurrencyAddress }),
        // We assume the provided gas value is with the native fee currency
        // If it's not, we add the static padding + a percentage buffer
        // (see SHORTCUT_NON_NATIVE_BUFFER_BPS above).
        gas: baseTx.gas + staticPadding + shortcutBuffer,
        _estimatedGasUse: baseTx._estimatedGasUse
          ? baseTx._estimatedGasUse + staticPadding + shortcutBuffer
          : undefined,
        _baseFeePerGas: baseFeePerGas,
        _nativeGas: baseTx.gas,
      })
    } else {
      const tx = gasCapTooSmall
        ? null
        : await tryEstimateTransaction({
            client,
            baseTransaction: baseTx,
            feeCurrencySymbol: feeCurrency.symbol,
            feeCurrencyAddress,
            maxFeePerGas,
            maxPriorityFeePerGas,
            baseFeePerGas,
            gasCap,
          })
      if (!tx && gasCap !== undefined) {
        const fallbackGas =
          (gasCap >= SAME_TOKEN_FALLBACK_GAS ? gasCap + BigInt(1) : SAME_TOKEN_FALLBACK_GAS) +
          BigInt(feeCurrency.isNative ? 0 : STATIC_GAS_PADDING)
        Logger.warn(TAG, `No room for gas in ${feeCurrency.symbol} after the spend amount`, {
          gasCap: gasCap.toString(),
          fallbackGas: fallbackGas.toString(),
        })
        transactions.push({
          ...baseTx,
          maxFeePerGas,
          maxPriorityFeePerGas,
          ...(feeCurrencyAddress && { feeCurrency: feeCurrencyAddress }),
          gas: fallbackGas,
          _estimatedGasUse: fallbackGas,
          _baseFeePerGas: baseFeePerGas,
        })
        continue
      }
      if (!tx) {
        // Post-approve fallback: if a prior tx in this batch was an ERC-20
        // approve, the revert is almost certainly the LATEST-state allowance
        // gap, not a real "no funds" condition. Use the fallback gas so the
        // whole batch prices instead of silently returning null (which would
        // present as `not-enough-balance-for-gas` to the user).
        const prevTxs = baseTransactions.slice(0, i)
        const anyPrevApprove = prevTxs.some((prev) =>
          prev.data?.toLowerCase().startsWith(APPROVE_SELECTOR)
        )
        if (anyPrevApprove) {
          const fallbackGas =
            POST_APPROVE_FALLBACK_GAS + BigInt(feeCurrency.isNative ? 0 : STATIC_GAS_PADDING)
          Logger.warn(
            TAG,
            `Post-approve fallback gas for feeCurrency ${feeCurrency.symbol} at batch index ${i}`,
            {
              fallbackGas: fallbackGas.toString(),
              feeCurrency: feeCurrencyAddress,
              from: baseTx.from,
              to: baseTx.to,
              txData: baseTx.data?.toString().substring(0, 100),
            }
          )
          transactions.push({
            ...baseTx,
            maxFeePerGas,
            maxPriorityFeePerGas,
            ...(feeCurrencyAddress && { feeCurrency: feeCurrencyAddress }),
            gas: fallbackGas,
            _estimatedGasUse: fallbackGas,
            _baseFeePerGas: baseFeePerGas,
          })
          continue
        }
        return null
      }
      transactions.push(tx)
    }
  }

  return transactions
}

/**
 * Prepare transactions to submit to the blockchain.
 *
 * Adds "maxFeePerGas" and "maxPriorityFeePerGas" fields to base transactions. Adds "gas" field to base
 *  transactions if they do not already include them.
 *
 * NOTE: throws if spendTokenAmount exceeds the user's balance of that token, unless throwOnSpendTokenAmountExceedsBalance is false
 *
 * @param feeCurrencies
 * @param spendToken
 * @param spendTokenAmount BigNumber in smallest unit
 * @param decreasedAmountGasFeeMultiplier
 * @param baseTransactions
 * @param throwOnSpendTokenAmountExceedsBalance
 * @param isGasSubsidized
 */
export async function prepareTransactions({
  feeCurrencies,
  spendToken,
  spendTokenAmount = new BigNumber(0),
  decreasedAmountGasFeeMultiplier = 1,
  baseTransactions,
  throwOnSpendTokenAmountExceedsBalance = true,
  isGasSubsidized = false,
  origin,
}: {
  feeCurrencies: TokenBalance[]
  spendToken?: TokenBalance
  spendTokenAmount?: BigNumber
  decreasedAmountGasFeeMultiplier?: number
  baseTransactions: (TransactionRequest & { gas?: bigint })[]
  throwOnSpendTokenAmountExceedsBalance?: boolean
  isGasSubsidized?: boolean
  origin: TransactionOrigin
}): Promise<PreparedTransactionsResult> {
  if (!spendToken && spendTokenAmount.isGreaterThan(0)) {
    throw new Error(
      `prepareTransactions requires a spendToken if spendTokenAmount is greater than 0. spendTokenAmount: ${spendTokenAmount.toString()}`
    )
  }
  if (
    throwOnSpendTokenAmountExceedsBalance &&
    spendToken &&
    spendTokenAmount.isGreaterThan(spendToken.balance.shiftedBy(spendToken.decimals))
  ) {
    throw new Error(
      `Cannot prepareTransactions for amount greater than balance. Amount: ${spendTokenAmount.toString()}, Balance: ${spendToken.balance.toString()}, Decimals: ${
        spendToken.decimals
      }`
    )
  }
  const gasFees: Array<{
    feeCurrency: TokenBalance
    maxGasFeeInDecimal: BigNumber
    estimatedGasFeeInDecimal: BigNumber
  }> = []
  let skippedFeeCurrencyError: unknown
  let estimatesReturned = 0
  for (const feeCurrency of feeCurrencies) {
    if (feeCurrency.balance.isLessThanOrEqualTo(0) && !isGasSubsidized) {
      // No balance, try next fee currency
      continue
    }
    const spendsFeeCurrency =
      !isGasSubsidized &&
      !!spendToken &&
      spendToken.tokenId === feeCurrency.tokenId &&
      spendTokenAmount.isGreaterThan(0)
    let estimatedTransactions: TransactionRequest[] | null
    try {
      estimatedTransactions = await tryEstimateTransactions(
        baseTransactions,
        feeCurrency,
        isGasSubsidized,
        spendsFeeCurrency ? spendTokenAmount : undefined
      )
    } catch (error) {
      // A non-native fee currency can fail on its own (gas price or estimate
      // in that currency); the next candidate may still work. If no candidate
      // returns transactions, the first error is rethrown below, so a real
      // revert is not reported as a missing network fee.
      if (feeCurrency.isNative) throw error
      Logger.warn(TAG, `Skipping fee currency ${feeCurrency.symbol}: estimate failed`, error)
      if (skippedFeeCurrencyError === undefined) skippedFeeCurrencyError = error
      continue
    }
    if (!estimatedTransactions) {
      // Not enough balance to pay for gas, try next fee currency
      continue
    }
    estimatesReturned += 1
    const feeDecimals = getFeeDecimals(estimatedTransactions, feeCurrency)
    const maxGasFee = getMaxGasFee(estimatedTransactions)
    const maxGasFeeInDecimal = maxGasFee.shiftedBy(-feeDecimals)
    const estimatedGasFee = getEstimatedGasFee(estimatedTransactions)
    const estimatedGasFeeInDecimal = estimatedGasFee?.shiftedBy(-feeDecimals)
    gasFees.push({ feeCurrency, maxGasFeeInDecimal, estimatedGasFeeInDecimal })
    // Use MAX (not estimated) for the balance-can-cover check. Forno enforces
    // `gasLimit × maxFeePerGas + value` at submit time and rejects with a raw
    // "insufficient funds for gas * price + value" if balance is between
    // estimated and max. When that happens the picker has already committed
    // to this feeCurrency, so the fee-currency cascade (fall through to the
    // next candidate: COPm, USDm, USDC, USDT via CIP-64) never runs and the
    // user sees a cryptic failure instead of the proper 'not-enough-balance-
    // for-gas' UI path OR the transparent stable-gas payment.
    // The previous "estimated" comment ("more realistic than max") described
    // UI display accuracy, but the check here decides whether the tx CAN be
    // submitted at all, so it must match what the node will actually enforce.
    // Real-world trigger (2026-08-26): Celo baseFeePerGas spiked to 200 gwei;
    // maxFeePerGas via wallet 2.0× multiplier hits 400 gwei, so a Squid ~1M
    // gas swap requires ~0.4 CELO to submit while the estimated (using
    // `_estimatedGasUse = gas × 0.6` and effective baseFee+priority ≈ 205
    // gwei) reads ~0.12 CELO. A wallet with 0.246 CELO cleared the estimated
    // check, then Forno rejected at submit — no fallback to COPm/USDm/etc.
    if (maxGasFeeInDecimal.isGreaterThan(feeCurrency.balance) && !isGasSubsidized) {
      // Not enough balance to pay for gas, try next fee currency
      continue
    }
    const spendAmountDecimal = spendTokenAmount.shiftedBy(-(spendToken?.decimals ?? 0))

    // For same-token transactions, check if amount + gas exceeds balance
    if (
      spendToken &&
      spendToken.tokenId === feeCurrency.tokenId &&
      spendAmountDecimal.plus(maxGasFeeInDecimal).isGreaterThan(spendToken.balance) &&
      !isGasSubsidized
    ) {
      // Not enough balance to pay for amount + gas, try next fee currency
      continue
    }

    // For different-token transactions or when no spend token, check if gas alone exceeds fee currency balance
    if (
      (!spendToken || spendToken.tokenId !== feeCurrency.tokenId) &&
      maxGasFeeInDecimal.isGreaterThan(feeCurrency.balance) &&
      !isGasSubsidized
    ) {
      // Not enough balance to pay for gas, try next fee currency
      continue
    }

    // This is the one we can use
    addFeeCurrencyBreadcrumb(feeCurrency, { origin, stage: 'prepared' })
    return {
      type: 'possible',
      transactions: estimatedTransactions,
      feeCurrency,
    } satisfies PreparedTransactionsPossible
  }

  if (skippedFeeCurrencyError !== undefined && estimatesReturned === 0) {
    throw skippedFeeCurrencyError
  }

  if (feeCurrencies.length > 0) {
    // there should always be at least one fee currency, the if is just a safeguard
    AppAnalytics.track(TransactionEvents.transaction_prepare_insufficient_gas, {
      origin,
      networkId: feeCurrencies[0].networkId,
    })

    // Cascade exhausted with the user holding balance in at least one fee
    // currency: probable calibration bug (over-estimated gas fee, wrong
    // token balance, or fee currency directory rate stale). "User has zero
    // of everything" is a legitimate state; "user has USDT but cascade
    // rejects USDT" is the actionable case, so we only fire captureBusinessError
    // when at least one currency had a positive balance. Fingerprint groups
    // by origin so we can tell which flow (swap, send, earn, etc.) is
    // over-estimating gas.
    const hasAnyBalance = feeCurrencies.some((c) => c.balance && c.balance.gt(0))
    if (hasAnyBalance) {
      captureBusinessError(new Error('fee_currency_cascade_exhausted_with_balance'), {
        feature: 'fee_currency',
        provider: 'internal',
        action: 'cascade',
        errorCode: 'cascade_exhausted_with_balance',
        extra: {
          origin,
          networkId: feeCurrencies[0].networkId,
          currencyCount: feeCurrencies.length,
          // Symbols only, no addresses / balances (both are PII per the
          // wallet's Sentry policy). Symbols tell us WHICH currencies
          // were candidates without leaking the user's holdings.
          symbolsAttempted: feeCurrencies.map((c) => c.symbol),
          // Boolean flags per candidate: whether balance was > 0. Lets
          // Sentry group "cascade rejected everything even though X had
          // balance" without exposing amounts.
          balancePresenceBySymbol: Object.fromEntries(
            feeCurrencies.map((c) => [c.symbol, !!(c.balance && c.balance.gt(0))])
          ),
        },
      })
    }
  }

  // So far not enough balance to pay for gas
  // let's see if we can decrease the spend amount, if provided
  // if no spend amount is provided, we conclude that the user does not have enough balance to pay for gas
  const result = gasFees.find(({ feeCurrency }) => feeCurrency.tokenId === spendToken?.tokenId)
  if (
    !spendToken ||
    !result ||
    result.maxGasFeeInDecimal.isGreaterThan(result.feeCurrency.balance)
  ) {
    // Can't decrease the spend amount
    const shortfall = smallestFeeShortfall(gasFees, spendToken)
    return {
      type: 'not-enough-balance-for-gas',
      feeCurrencies,
      ...(shortfall && { shortfall }),
    } satisfies PreparedTransactionsNotEnoughBalanceForGas
  }

  // We can decrease the spend amount to pay for gas,
  // We'll ask the user if they want to proceed
  // Use estimated gas fee for more accurate max amount calculation
  const gasForCalculation = result.estimatedGasFeeInDecimal || result.maxGasFeeInDecimal
  const adjustedMaxGasFee = gasForCalculation.times(decreasedAmountGasFeeMultiplier)
  const maxAmount = spendToken.balance.minus(adjustedMaxGasFee)

  return {
    type: 'need-decrease-spend-amount-for-gas',
    feeCurrency: result.feeCurrency,
    maxGasFeeInDecimal: adjustedMaxGasFee,
    estimatedGasFeeInDecimal: result.estimatedGasFeeInDecimal,
    decreasedSpendAmount: maxAmount,
  } satisfies PreparedTransactionsNeedDecreaseSpendAmountForGas
}

/**
 * Prepare a transaction for sending an ERC-20 token with the 'transfer' method.
 *
 * @param fromWalletAddress the address of the wallet sending the transaction
 * @param toWalletAddress the address of the wallet receiving the token
 * @param sendToken the token to send
 * @param amount the amount of the token to send, denominated in the smallest units for that token
 * @param feeCurrencies the balances of the currencies to consider using for paying the transaction fee
 *
 * @param prepareTxs a function that prepares the transactions (for unit testing-- should use default everywhere else)
 */
export async function prepareERC20TransferTransaction(
  {
    fromWalletAddress,
    toWalletAddress,
    sendToken,
    amount,
    feeCurrencies,
  }: {
    fromWalletAddress: string
    toWalletAddress: string
    sendToken: TokenBalanceWithAddress
    amount: bigint
    feeCurrencies: TokenBalance[]
  },
  prepareTxs = prepareTransactions // for unit testing
): Promise<PreparedTransactionsResult> {
  const baseSendTx: TransactionRequest = {
    from: fromWalletAddress as Address,
    to: sendToken.address as Address,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [toWalletAddress as Address, amount],
    }),
  }
  return prepareTxs({
    feeCurrencies,
    spendToken: sendToken,
    spendTokenAmount: new BigNumber(amount.toString()),
    decreasedAmountGasFeeMultiplier: 1,
    baseTransactions: [baseSendTx],
    origin: 'send',
  })
}

/**
 * Prepare a transaction for sending native asset.
 *
 * @param fromWalletAddress - sender address
 * @param toWalletAddress - recipient address
 * @param amount the amount of the token to send, denominated in the smallest units for that token
 * @param feeCurrencies - tokens to consider using for paying the transaction fee
 * @param sendToken - native asset to send. MUST be native asset (e.g. sendable using the 'value' field of a transaction, like ETH or CELO)
 *
 * @param prepareTxs a function that prepares the transactions (for unit testing-- should use default everywhere else)
 **/
export function prepareSendNativeAssetTransaction(
  {
    fromWalletAddress,
    toWalletAddress,
    amount,
    feeCurrencies,
    sendToken,
  }: {
    fromWalletAddress: string
    toWalletAddress: string
    amount: bigint
    feeCurrencies: TokenBalance[]
    sendToken: NativeTokenBalance
  },
  prepareTxs = prepareTransactions
): Promise<PreparedTransactionsResult> {
  const baseSendTx: TransactionRequest = {
    from: fromWalletAddress as Address,
    to: toWalletAddress as Address,
    value: amount,
  }
  return prepareTxs({
    feeCurrencies,
    spendToken: sendToken,
    spendTokenAmount: new BigNumber(amount.toString()),
    decreasedAmountGasFeeMultiplier: 1,
    baseTransactions: [baseSendTx],
    origin: 'send',
  })
}

/**
 * Given prepared transactions, get the fee currency and amounts in decimals
 *
 * @param prepareTransactionsResult
 */
export function getFeeCurrencyAndAmounts(
  prepareTransactionsResult: PreparedTransactionsResult | undefined
): {
  feeCurrency: TokenBalance | undefined
  maxFeeAmount: BigNumber | undefined
  estimatedFeeAmount: BigNumber | undefined
} {
  let feeCurrency = undefined
  let maxFeeAmount = undefined
  let estimatedFeeAmount = undefined
  if (prepareTransactionsResult?.type === 'possible') {
    feeCurrency = prepareTransactionsResult.feeCurrency
    // Trivial-possible with zero transactions (e.g. Uniswap V4 quote where
    // the user already granted the ERC20 approve to Permit2 in a prior
    // session, so there is nothing to submit at quote time; the real
    // follower tx is built later by the uniswap-v4 saga via /build-tx).
    // getFeeDecimals throws if it can't reconcile the tx-side fee currency
    // with the passed feeCurrency, but there are no txs here so there is
    // no fee to compute either.
    if (prepareTransactionsResult.transactions.length === 0) {
      maxFeeAmount = new BigNumber(0)
      estimatedFeeAmount = new BigNumber(0)
    } else {
      const feeDecimals = getFeeDecimals(prepareTransactionsResult.transactions, feeCurrency)
      maxFeeAmount = getMaxGasFee(prepareTransactionsResult.transactions).shiftedBy(-feeDecimals)
      estimatedFeeAmount = getEstimatedGasFee(prepareTransactionsResult.transactions).shiftedBy(
        -feeDecimals
      )
    }
  } else if (prepareTransactionsResult?.type === 'need-decrease-spend-amount-for-gas') {
    feeCurrency = prepareTransactionsResult.feeCurrency
    maxFeeAmount = prepareTransactionsResult.maxGasFeeInDecimal
    estimatedFeeAmount = prepareTransactionsResult.estimatedGasFeeInDecimal
  }
  return {
    feeCurrency,
    maxFeeAmount,
    estimatedFeeAmount,
  }
}

/**
 * Given prepared transaction(s), get the fee currency set.
 * IMPORTANT: it can be a fee currency adapter address, not the actual fee currency address
 *
 * NOTE: throws if the fee currency is not the same for all transactions
 */
export function getFeeCurrency(preparedTransactions: TransactionRequest[]): Address | undefined
export function getFeeCurrency(preparedTransaction: TransactionRequest): Address | undefined
export function getFeeCurrency(x: TransactionRequest[] | TransactionRequest): Address | undefined {
  const preparedTransactions = Array.isArray(x) ? x : [x]

  const feeCurrencies = preparedTransactions.map(_getFeeCurrency)
  // The prepared transactions should always use the same fee currency
  // throw if that's not the case
  if (
    feeCurrencies.length > 1 &&
    feeCurrencies.some((feeCurrency) => feeCurrency !== feeCurrencies[0])
  ) {
    throw new Error('Unexpected usage of multiple fee currencies for prepared transactions')
  }

  return feeCurrencies[0]
}

function _getFeeCurrency(prepareTransaction: TransactionRequest): Address | undefined {
  if ('feeCurrency' in prepareTransaction) {
    return prepareTransaction.feeCurrency
  }

  return undefined
}

export function getFeeCurrencyToken(
  preparedTransactions: TransactionRequest[],
  networkId: NetworkId,
  tokensById: TokenBalances,
  // Optional synthesized native fee-currency token (typically CELO on
  // celo-mainnet). Passed by callers that use the fee-currency selector's
  // synthesized-CELO entry: CELO is excluded from ALLOWED_TOKEN_IDS so
  // tokensById does NOT contain it, but after PR #326 (Bug E reversal) CELO
  // is the first-choice fee currency and any tx that pays gas in CELO has
  // NO `feeCurrency` field (native gas).
  nativeFeeCurrency?: TokenBalance
): TokenBalance | undefined {
  const feeCurrencyAdapterOrAddress = getFeeCurrency(preparedTransactions)

  // First try store lookup (matches for both native-gas via
  // `celo-mainnet:native` and for ERC20 fee currencies via their address).
  const feeCurrencyToken = tokensById[getTokenId(networkId, feeCurrencyAdapterOrAddress)]
  if (feeCurrencyToken) {
    return feeCurrencyToken
  }

  // Then adapter-address lookup (CIP-64 adapters register under a different
  // address than the underlying token; scan the store for a match).
  if (feeCurrencyAdapterOrAddress) {
    const byAdapter = Object.values(tokensById).find(
      (token) =>
        token &&
        token.networkId === networkId &&
        token.feeCurrencyAdapterAddress === feeCurrencyAdapterOrAddress
    )
    if (byAdapter) {
      return byAdapter
    }

    // Non-native fee currency address that we still can't resolve — real
    // missing data. Log for visibility.
    Logger.error(
      TAG,
      `Could not find fee currency token for prepared transactions with feeCurrency set to '${feeCurrencyAdapterOrAddress}' in network ${networkId}`
    )
    return undefined
  }

  // Native gas (no feeCurrency field on the prepared tx) and no store hit
  // (CELO is excluded from ALLOWED_TOKEN_IDS post PR #326 Bug E reversal).
  // Use the synthesized entry if the caller passed one; otherwise return
  // undefined SILENTLY (no error log). Callers that only need the token
  // for optional analytics enrichment don't always have easy access to the
  // synthesized entry and undefined is a valid state, not a bug.
  if (nativeFeeCurrency && nativeFeeCurrency.networkId === networkId) {
    return nativeFeeCurrency
  }
  return undefined
}

export function getFeeDecimals(
  preparedTransactions: TransactionRequest[],
  feeCurrency: TokenBalance
): number {
  const feeCurrencyAdapterOrAddress = getFeeCurrency(preparedTransactions)
  if (!feeCurrencyAdapterOrAddress) {
    if (!feeCurrency.isNative) {
      // This should never happen
      throw new Error(`Passed fee currency (${feeCurrency.tokenId}) must be native`)
    }
    return feeCurrency.decimals
  }

  if (feeCurrencyAdapterOrAddress === feeCurrency.feeCurrencyAdapterAddress) {
    if (feeCurrency.feeCurrencyAdapterDecimals === undefined) {
      // This should never happen
      throw new Error(
        `Passed fee currency (${feeCurrency.tokenId}) does not have 'feeCurrencyAdapterDecimals' set`
      )
    }
    return feeCurrency.feeCurrencyAdapterDecimals
  }

  if (feeCurrencyAdapterOrAddress === feeCurrency.address) {
    return feeCurrency.decimals
  }

  // This should never happen
  throw new Error(
    `Passed fee currency (${feeCurrency.tokenId}) does not match the fee currency of the prepared transactions (${feeCurrencyAdapterOrAddress})`
  )
}
