import { createAction, PayloadAction } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { Address, Hex, decodeFunctionData, erc20Abi } from 'viem'
import { v4 as uuidv4 } from 'uuid'
import {
  COPM_ADDRESS_CELO,
  COPM_DECIMALS,
  MENTO_ROUTER_ABI,
  MENTO_ROUTER_ADDRESS_CELO,
  MentoDirection,
  MentoOracleUnavailableError,
  USDC_ADDRESS_CELO,
  USDC_DECIMALS,
  inputTokenFor,
} from 'src/bridgeramp/mentoRouter'
import { Actions as AccountActions } from 'src/account/actions'
import { openUrl } from 'src/app/actions'
import { prepareBridgeRampCalls } from 'src/bridgeramp/prepare'
import { DepositRouteTokens, quoteDepositConversionRoute } from 'src/bridgeramp/depositRoute'
import { UsdcRange, usdcInRange, usdcTierRange } from 'src/bridgeramp/limits'
import {
  CreatePartyRequest,
  createDepositAccount,
  Destination,
  Withdrawal,
  createFirstPartyDestination,
  createParty,
  createWithdrawQuote,
  createWithdrawal,
  getDestination,
  getParty,
  getWithdrawal,
  listDestinations,
} from 'src/bridgeramp/api'
import { moneyOf } from 'src/bridgeramp/money'
import { openWalletPartySession } from 'src/bridgeramp/platformClient'
import { revokeBridgeRampSessionSaga } from 'src/bridgeramp/revokeSession'
import {
  bridgeRampDepositSelector,
  bridgeRampPartySelector,
  bridgeRampSessionSelector,
  bridgeRampSwapSelector,
  bridgeRampWithdrawSelector,
} from 'src/bridgeramp/selectors'
import {
  BridgeRampSwapErrorCode,
  destinationRegisterFailed,
  destinationRegistering,
  destinationUpdated,
  destinationsFailed,
  destinationsLoaded,
  depositBaselineUpdated,
  depositConvertAmountAdjusted,
  depositArrivedInDollars,
  depositConverting,
  depositCreating,
  depositInstructionsSeen,
  depositRebaselined,
  depositSettleGuardCleared,
  depositDetected,
  depositKept,
  depositFailed,
  depositReady,
  depositSettled,
  destinationsLoading,
  onboardingFailed,
  onboardingSubmitting,
  partyFailed,
  partyLoaded,
  partyLoading,
  partyNeedsOnboarding,
  sessionCleared,
  sessionOpened,
  swapBroadcast,
  swapConfirmed,
  swapFailed,
  swapSubmitting,
  withdrawAwaitingPayout,
  withdrawTransferPlanned,
  withdrawCreating,
  withdrawFailed,
  withdrawPollTimedOut,
  withdrawReady,
  withdrawQuoteRefreshed,
  withdrawQuoteRefreshFailed,
  withdrawPayoutUpdated,
  payoutOutcome,
  withdrawReset,
} from 'src/bridgeramp/slice'
import { forgetRampLosses } from 'src/bridgeramp/lossAcceptance'
import { BRIDGE_RAMP_QUOTE_TTL_SECONDS } from 'src/bridgeramp/swapCalls'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  assertCopmSwapTransactions,
  assertPermit2SwapTransactions,
  isAllowedCopmSwapRouter,
  usdcReceivedInReceipt,
} from 'src/swap/copmToExactUsdc'
import { fillPermit2Swap } from 'src/swap/permit2SwapCall'
import { normalizeSwapProvider } from 'src/swap/quoteGuards'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { isServiceError } from 'src/tucopramp/serviceErrors'
import { CLIENT_LIMIT_EXCEEDED } from 'src/tucopramp/clientLimitErrors'
import {
  sendUsdcToBridgeWithdrawal,
  SendUsdcToBridgeWithdrawalPayload,
  sendUsdcToBridgeWithdrawalSaga,
} from 'src/usdcramp/saga'
import { BaseStandbyTransaction } from 'src/transactions/slice'
import { NetworkId, TokenTransactionTypeV2, newTransactionContext } from 'src/transactions/types'
import { TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { sleep } from 'src/utils/sleep'
import { publicClient } from 'src/viem'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { TransactionRequest } from 'src/viem/prepareTransactions'
import {
  SerializableTransactionRequest,
  getSerializablePreparedTransactions,
} from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
import { clearFlow, findRecordByIndexSelector } from 'src/viem/sentTransactionLog'
import { isEmailVerified } from 'src/bridgeramp/party/emailCheck'
import { getKeychainAccounts } from 'src/web3/contracts'
import { KeychainAccounts } from 'src/web3/KeychainAccounts'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { withPin } from 'src/tucopramp/pinSaga'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import i18n from 'src/i18n'
import { Task } from '@redux-saga/types'
import {
  call,
  delay,
  fork,
  join,
  put,
  race,
  select,
  take,
  takeEvery,
  takeLatest,
  takeLeading,
} from 'typed-redux-saga'
import { swapReferencePricesSelector } from 'src/swap/referencePrices'

const TAG = 'bridgeramp/saga'

export interface ExecuteBridgeRampSwapPayload {
  flowId: string
  direction: MentoDirection
  // Base units as decimal strings (see slice).
  amountIn: string
  quotedAmountOut: string
  quotedAt: number
  // Expected output recipient: the user's liquidation address (withdraw) or
  // the user's own wallet (deposit conversion). Checked against the calldata
  // before anything is signed.
  recipient: Address
  // [approve, swap] from prepareBridgeRampCalls, already fee-priced.
  serializablePreparedTransactions: SerializableTransactionRequest[]
  // Who built the calls: our backend's quote (checked against the provider's
  // routers) or the on-chain market. Mento when left out.
  route?: 'mento' | 'backend'
  provider?: string
  // Pesos withdraw: once the swap delivered at least this USDC (base units)
  // to `recipient` (the user's wallet), send exactly this much on to the
  // withdrawal address. Only signing callers pass it.
  transferUsdc?: string
  // Deposit conversion on the backend route: the COPm (base units) the swap
  // guarantees to `recipient`; a receipt paying less is reported.
  minReceived?: string
  // Backend two-pool route on a wallet without code: the swap is a placeholder
  // that is signed for and built right before sending.
  permit2?: UniswapV4Permit2Metadata
  // Only check a swap that was already broadcast (receipt unknown, or the
  // app restarted while waiting): wait for the logged transaction, or for
  // `swapTxHash` when the log no longer has it. Never signs.
  waitOnly?: { swapTxHash: string | null }
}

export const executeBridgeRampSwap =
  createAction<ExecuteBridgeRampSwapPayload>('bridgeramp/executeSwap')

export class RampTransactionGuardError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RampTransactionGuardError'
  }
}

// Last line of defence before signing: the two transactions must be exactly
// "approve the Router for amountIn of the input token" and "swap amountIn on
// the Router with the output going to `recipient`". The screen builds these
// itself, but a stale closure or a bug upstream must never turn into a swap
// whose USDC lands somewhere else.
export function assertRampTransactions(
  txs: Pick<SerializableTransactionRequest, 'to' | 'data'>[],
  expected: { direction: MentoDirection; amountIn: bigint; recipient: Address }
) {
  if (txs.length !== 2) {
    throw new RampTransactionGuardError(`expected 2 transactions, got ${txs.length}`)
  }
  const [approveTx, swapTx] = txs
  const inputToken = inputTokenFor(expected.direction).toLowerCase()

  if ((approveTx.to ?? '').toLowerCase() !== inputToken) {
    throw new RampTransactionGuardError('approve is not on the input token')
  }
  const approve = decodeFunctionData({ abi: erc20Abi, data: (approveTx.data ?? '0x') as Hex })
  if (approve.functionName !== 'approve') {
    throw new RampTransactionGuardError(`first tx is ${approve.functionName}, not approve`)
  }
  const [spender, allowance] = approve.args as readonly [Address, bigint]
  if (spender.toLowerCase() !== MENTO_ROUTER_ADDRESS_CELO.toLowerCase()) {
    throw new RampTransactionGuardError('approve spender is not the Mento Router')
  }
  if (allowance !== expected.amountIn) {
    throw new RampTransactionGuardError('approve amount does not match amountIn')
  }

  if ((swapTx.to ?? '').toLowerCase() !== MENTO_ROUTER_ADDRESS_CELO.toLowerCase()) {
    throw new RampTransactionGuardError('swap is not on the Mento Router')
  }
  const swap = decodeFunctionData({ abi: MENTO_ROUTER_ABI, data: (swapTx.data ?? '0x') as Hex })
  if (swap.functionName !== 'swapExactTokensForTokens') {
    throw new RampTransactionGuardError(`second tx is ${swap.functionName}, not a swap`)
  }
  const [amountIn, , routes, to] = swap.args as unknown as readonly [
    bigint,
    bigint,
    readonly { from: Address; to: Address }[],
    Address,
    bigint,
  ]
  if (amountIn !== expected.amountIn) {
    throw new RampTransactionGuardError('swap amountIn does not match')
  }
  if (routes.length === 0 || routes[0].from.toLowerCase() !== inputToken) {
    throw new RampTransactionGuardError('swap route does not start at the input token')
  }
  if (to.toLowerCase() !== expected.recipient.toLowerCase()) {
    throw new RampTransactionGuardError('swap recipient does not match')
  }
}

// Same last line of defence for the backend route: the router must be on the
// provider's allowlist and the calls exactly [approve?, swap] from `recipient`
// (the user's wallet) for `amountIn` COPm.
export function assertBackendRampTransactions(
  txs: SerializableTransactionRequest[],
  expected: {
    amountIn: bigint
    recipient: Address
    provider: string
    direction?: MentoDirection
    // The calls come from a Permit2 plan already filled by build-tx.
    permit2?: boolean
  }
) {
  if (expected.permit2) {
    if (normalizeSwapProvider(expected.provider) !== 'uniswap-v4') {
      throw new RampTransactionGuardError(`permit2 from ${expected.provider}`)
    }
    try {
      assertPermit2SwapTransactions(txs as unknown as TransactionRequest[], {
        walletAddress: expected.recipient,
        sellTokenAddress: inputTokenFor(expected.direction ?? 'copmToUsdc'),
        amountIn: expected.amountIn,
        built: true,
      })
    } catch (err) {
      throw new RampTransactionGuardError(err instanceof Error ? err.message : String(err))
    }
    return
  }
  const router = txs[txs.length - 1]?.to ?? ''
  if (!isAllowedCopmSwapRouter(expected.provider, router)) {
    throw new RampTransactionGuardError(`router not allowed for ${expected.provider}`)
  }
  try {
    assertCopmSwapTransactions(txs as unknown as TransactionRequest[], {
      walletAddress: expected.recipient,
      sellTokenAddress: inputTokenFor(expected.direction ?? 'copmToUsdc'),
      allowanceTarget: router,
      copmIn: expected.amountIn,
      // The deposit builds its own approve: always there, exactly the USDC converted.
      exactApprove: expected.direction === 'usdcToCopm',
    })
  } catch (err) {
    throw new RampTransactionGuardError(err instanceof Error ? err.message : String(err))
  }
}

// Reads the allowance the approve call sets, for its own token, owner and
// spender. A read that fails counts as not covered, so the approve is signed again.
export async function approveStillCovers(
  approveTx: Pick<SerializableTransactionRequest, 'from' | 'to' | 'data'>
): Promise<boolean> {
  try {
    const decoded = decodeFunctionData({ abi: erc20Abi, data: (approveTx.data ?? '0x') as Hex })
    if (decoded.functionName !== 'approve' || !approveTx.from || !approveTx.to) return false
    const [spender, amount] = decoded.args as readonly [Address, bigint]
    const allowance = await publicClient[
      networkIdToNetwork[NetworkId['celo-mainnet']]
    ].readContract({
      address: approveTx.to as Address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [approveTx.from as Address, spender],
    })
    return allowance >= amount
  } catch {
    return false
  }
}

function tokenIdsFor(direction: MentoDirection): { inTokenId: string; outTokenId: string } {
  return direction === 'copmToUsdc'
    ? { inTokenId: networkConfig.copmTokenId, outTokenId: networkConfig.usdcTokenId }
    : { inTokenId: networkConfig.usdcTokenId, outTokenId: networkConfig.copmTokenId }
}

function wholeAmount(baseUnits: string, direction: MentoDirection, side: 'in' | 'out'): string {
  const decimals = (direction === 'copmToUsdc') === (side === 'in') ? COPM_DECIMALS : USDC_DECIMALS
  return new BigNumber(baseUnits).shiftedBy(-decimals).toString()
}

// Index of the swap in the [approve, swap] pair sent by sendPreparedTransactions.
const SWAP_TX_INDEX = 1

// The sendPreparedTransactions idempotency key for a ramp swap.
function sentLogFlowId(flowId: string): string {
  return `bridgeramp-${flowId}`
}

// Signs and broadcasts the [approve, swap] pair, then waits for the swap
// receipt. The swap is one transaction with the output delivered straight
// to `recipient`, so for the off-ramp a revert means the user still has
// every COPm (minus gas) and nothing reached Bridge; there is no partial
// state to clean up.
//
// The per-flowId sent-tx record is cleared once the outcome is known
// (mined, success or revert), so the next attempt signs fresh transactions.
// When the receipt cannot be read the record is kept: a retry with the same
// flowId only waits for that transaction and never signs a second one.
export const SWAP_RECEIPT_TIMEOUT_MS = 60_000

export function* executeBridgeRampSwapSaga(action: PayloadAction<ExecuteBridgeRampSwapPayload>) {
  const {
    flowId,
    direction,
    amountIn,
    quotedAmountOut,
    quotedAt,
    recipient,
    serializablePreparedTransactions,
    waitOnly,
    route = 'mento',
    provider,
    transferUsdc,
    minReceived,
    permit2,
  } = action.payload
  const logFlowId = sentLogFlowId(flowId)
  yield* put(swapSubmitting({ flowId, direction, amountIn, quotedAmountOut, recipient }))

  const fail = function* (code: BridgeRampSwapErrorCode, error: Error, actionName: string) {
    Logger.warn(TAG, `swap ${flowId} failed: ${actionName}`, error)
    yield* put(swapFailed({ code }))
    captureBusinessError(error, {
      feature: 'bridgeramp',
      provider: route === 'mento' ? 'mento' : provider === 'squid' ? 'squid' : 'internal',
      action: actionName,
      errorCode: code,
      extra: { direction, route, swapProvider: provider },
    })
  }

  let swapHash: Hex
  let approveHash: Hex | null = null
  // A swap already broadcast for this flow (receipt unknown last time, or the
  // app closed while waiting): only wait for it. Nothing is signed, so the
  // quote age and the new calldata do not matter.
  // A status check also trusts a record whose earlier receipt wait failed:
  // that transaction may still land.
  const alreadySent = yield* select(findRecordByIndexSelector, logFlowId, SWAP_TX_INDEX)
  const sentHash =
    alreadySent && (alreadySent.status !== 'failed' || waitOnly) ? alreadySent.hash : null
  const knownHash = sentHash ?? waitOnly?.swapTxHash ?? null
  if (knownHash) {
    const approveRecord = yield* select(findRecordByIndexSelector, logFlowId, 0)
    swapHash = knownHash as Hex
    approveHash = (approveRecord?.hash as Hex | undefined) ?? null
    Logger.info(TAG, `swap ${flowId} already broadcast, waiting for its receipt`, swapHash)
    yield* put(swapBroadcast({ approveTxHash: approveHash, swapTxHash: swapHash, resumed: true }))
  } else if (waitOnly) {
    // Nothing of this flow ever reached the network: the next Confirm signs.
    yield* fail(
      'broadcast_failed',
      new Error('no broadcast swap to check'),
      'swap_check_nothing_sent'
    )
    return
  } else {
    const now = Math.floor(Date.now() / 1000)
    if (now - quotedAt > BRIDGE_RAMP_QUOTE_TTL_SECONDS) {
      yield* fail('stale_quote', new Error('quote expired before signing'), 'swap_stale_quote')
      return
    }
    let transactions = serializablePreparedTransactions
    if (permit2) {
      // The least the swap must deliver: the USDC sent on, or the COPm guaranteed.
      const minBuy = direction === 'copmToUsdc' ? transferUsdc : minReceived
      try {
        if (route !== 'backend' || !minBuy) throw new Error('permit2 outside a backend plan')
        transactions = yield* call(fillPermit2Swap, transactions, permit2, {
          walletAddress: recipient,
          sellTokenAddress: inputTokenFor(direction),
          amountIn: BigInt(amountIn),
          minBuyAmount: BigInt(minBuy),
        })
      } catch (err) {
        yield* fail(
          'broadcast_failed',
          err instanceof Error ? err : new Error(String(err)),
          'swap_permit2_build_failed'
        )
        return
      }
    }
    try {
      if (route === 'backend') {
        assertBackendRampTransactions(transactions, {
          amountIn: BigInt(amountIn),
          recipient,
          provider: provider ?? '',
          direction,
          permit2: !!permit2,
        })
      } else {
        assertRampTransactions(transactions, {
          direction,
          amountIn: BigInt(amountIn),
          recipient,
        })
      }
    } catch (err) {
      yield* fail(
        'invalid_recipient',
        err instanceof Error ? err : new Error(String(err)),
        'swap_guard_rejected'
      )
      return
    }

    // An approve left by an earlier try (the app closed before the swap went
    // out) is only reused when it still covers this pair's spender and amount.
    // With a swap logged the approve may already be spent by it: the send
    // resolves that swap first, so the flow is never cleared here.
    const approveRecord = yield* select(findRecordByIndexSelector, logFlowId, 0)
    if (approveRecord && !alreadySent && transactions.length === 2) {
      const covered = yield* call(approveStillCovers, transactions[0])
      if (!covered) yield* put(clearFlow({ flowId: logFlowId }))
    }

    const networkId = NetworkId['celo-mainnet']
    const { inTokenId, outTokenId } = tokenIdsFor(direction)
    const approveContext = newTransactionContext(TAG, `Bridge Ramp approve ${flowId}`)
    const swapContext = newTransactionContext(TAG, `Bridge Ramp swap ${flowId}`)

    const createApproveStandbyTx = (
      transactionHash: string,
      feeCurrencyId?: string
    ): BaseStandbyTransaction => ({
      context: approveContext,
      networkId,
      type: TokenTransactionTypeV2.Approval,
      transactionHash,
      tokenId: inTokenId,
      approvedAmount: wholeAmount(amountIn, direction, 'in'),
      feeCurrencyId,
    })
    // Off-ramp: from the user's ledger this is COPm leaving towards Bridge, so
    // it shows as a send to the liquidation address. On-ramp conversion: a
    // plain USDC -> COPm swap back into the same wallet.
    const createSwapStandbyTx = (
      transactionHash: string,
      feeCurrencyId?: string
    ): BaseStandbyTransaction =>
      direction === 'copmToUsdc' && !transferUsdc
        ? {
            context: swapContext,
            networkId,
            type: TokenTransactionTypeV2.Sent,
            amount: { value: `-${wholeAmount(amountIn, direction, 'in')}`, tokenId: inTokenId },
            address: recipient,
            metadata: {},
            transactionHash,
            feeCurrencyId,
          }
        : {
            context: swapContext,
            networkId,
            type: TokenTransactionTypeV2.SwapTransaction,
            inAmount: {
              value: wholeAmount(quotedAmountOut, direction, 'out'),
              tokenId: outTokenId,
            },
            outAmount: { value: wholeAmount(amountIn, direction, 'in'), tokenId: inTokenId },
            transactionHash,
            feeCurrencyId,
          }

    if (transferUsdc) {
      yield* put(withdrawTransferPlanned({ usdc: transferUsdc }))
    }
    try {
      const hashes = yield* call(
        sendPreparedTransactions,
        transactions,
        networkId,
        [createApproveStandbyTx, createSwapStandbyTx],
        false,
        logFlowId
      )
      ;[approveHash, swapHash] = hashes
      yield* put(swapBroadcast({ approveTxHash: approveHash, swapTxHash: swapHash }))
    } catch (err) {
      // If the swap itself made it out before the error, it may still land:
      // keep its record and report it as unconfirmed, never as "not sent".
      // A 'failed' record left too: only its receipt wait failed.
      const sentSwap = yield* select(findRecordByIndexSelector, logFlowId, SWAP_TX_INDEX)
      const broadcast = !!sentSwap
      yield* fail(
        broadcast ? 'receipt_unknown' : 'broadcast_failed',
        err instanceof Error ? err : new Error(String(err)),
        broadcast ? 'swap_receipt_failed' : 'swap_broadcast_failed'
      )
      return
    }
  }

  try {
    // Bounded so a deposit tap queued behind this wait is not held for long: on timeout the
    // swap stays broadcast (receipt_unknown) and the next check finishes it.
    const receipt = yield* call(
      [publicClient[networkIdToNetwork[NetworkId['celo-mainnet']]], 'waitForTransactionReceipt'],
      { hash: swapHash, timeout: SWAP_RECEIPT_TIMEOUT_MS }
    )
    // Mined: the outcome is final either way, so the next attempt for this
    // flowId must sign new transactions instead of replaying these hashes.
    yield* put(clearFlow({ flowId: logFlowId }))
    if (receipt.status !== 'success') {
      yield* fail('reverted', new Error(`Bridge Ramp swap reverted: ${swapHash}`), 'swap_reverted')
      return
    }
    if (
      transferUsdc &&
      usdcReceivedInReceipt(receipt, USDC_ADDRESS_CELO, recipient) < BigInt(transferUsdc)
    ) {
      yield* fail(
        'invalid_recipient',
        new Error(`swap ${swapHash} did not pay the wallet the USDC to send`),
        'swap_output_short'
      )
      return
    }
    if (
      minReceived &&
      usdcReceivedInReceipt(receipt, COPM_ADDRESS_CELO, recipient) < BigInt(minReceived)
    ) {
      // Mined and final: the COPm that did arrive is the user's. Only reported.
      captureBusinessError(new Error(`swap ${swapHash} paid less COPm than guaranteed`), {
        feature: 'bridgeramp',
        provider: provider === 'squid' ? 'squid' : 'internal',
        action: 'deposit_conversion_output_short',
        extra: { route, swapProvider: provider },
      })
    }
    yield* put(swapConfirmed({ confirmedAt: Math.floor(Date.now() / 1000) }))
    Logger.info(TAG, `swap ${flowId} confirmed`, swapHash)
  } catch (err) {
    // The tx was broadcast; we just could not confirm it from here. Keep the
    // sent-tx record so a retry waits for this same transaction.
    yield* fail(
      'receipt_unknown',
      err instanceof Error ? err : new Error(String(err)),
      'swap_receipt_failed'
    )
    return
  }
  if (transferUsdc) {
    yield* call(
      sendUsdcToBridgeWithdrawalSaga,
      sendUsdcToBridgeWithdrawal({ amount: transferUsdc })
    )
  }
}

// ---------------------------------------------------------------------------
// TuCOPRamp side: session, party, destinations, withdraw operation
// ---------------------------------------------------------------------------

export const fetchBridgeRampParty = createAction('bridgeramp/fetchParty')
// Opens the party's hosted KYC or terms page from a fresh read of the party.
export const openBridgeRampPartyLink = createAction<{ link: 'kyc' | 'tos' }>(
  'bridgeramp/openPartyLink'
)
export const fetchBridgeRampDestinations = createAction('bridgeramp/fetchDestinations')
export const createBridgeRampParty = createAction<{
  request: CreatePartyRequest
  idempotencyKey: string
}>('bridgeramp/createParty')
export const registerBridgeRampDestination = createAction<{
  breBKey: string
  idempotencyKey: string
}>('bridgeramp/registerDestination')
export interface StartBridgeRampWithdrawPayload {
  destinationId: string
  // COPm the user is sending, base units as a decimal string.
  copmAmountIn: string
  // Whole USDC (decimal string) the swap is guaranteed to deliver, i.e. the
  // Mento quote's amountOutMin. The COP estimate is computed for this.
  usdcMinOut: string
  idempotencyKey: string
  // 'dollars' when copmAmountIn is the user's own USDC (no swap). Defaults to pesos.
  currency?: 'pesos' | 'dollars'
}
export const startBridgeRampWithdraw = createAction<StartBridgeRampWithdrawPayload>(
  'bridgeramp/startWithdraw'
)
export interface RefreshBridgeRampWithdrawQuotePayload {
  // Whole USDC the swap is guaranteed to deliver now (fresh Mento amountOutMin), or the
  // dollars sent as they are.
  usdcMinOut: string
  idempotencyKey: string
}
export const refreshBridgeRampWithdrawQuote = createAction<RefreshBridgeRampWithdrawQuotePayload>(
  'bridgeramp/refreshWithdrawQuote'
)
export const pollBridgeRampWithdrawal = createAction<{ withdrawalId: string }>(
  'bridgeramp/pollWithdrawal'
)

// Reopen when less than this is left, so a request never races the expiry.
const SESSION_MIN_REMAINING_SECONDS = 60
const DESTINATION_POLL_DELAY_MS = 5_000
// The Bre-B directory usually answers in about a minute, but Ramp's docs say
// a destination can stay `pending` for up to ~10 minutes and explicitly ask
// consumers not to give up on a fixed shorter budget of their own. 144
// attempts at 5 s = 12 min, a cushion past the documented ceiling.
const DESTINATION_POLL_MAX_ATTEMPTS = 144
const WITHDRAWAL_POLL_DELAY_MS = 10_000
// The documented settlement window is 15 to 30 minutes after the USDC
// arrive (`settlement_time` on the withdrawal). The old 20-minute budget
// abandoned healthy payouts mid-window. 210 attempts at 10 s = 35 min,
// a cushion past the top of the window; see withdrawalPollMaxAttempts for
// the per-withdrawal value derived from `settlement_time` itself.
const WITHDRAWAL_POLL_MAX_ATTEMPTS = 210

function errorCodeOf(err: unknown, fallback: string): string {
  return err instanceof TucopRampError ? err.code : fallback
}

function requestIdOf(err: unknown): string | undefined {
  return err instanceof TucopRampError ? err.request_id : undefined
}

// What a refused withdraw quote leaves on screen: the code, the request id
// and, for amount_below_minimum, the minimum the API answered when it is in
// dollars. A minimum in pesos is the address floor the screen already shows.
function withdrawQuoteFailure(err: unknown) {
  const minimum =
    err instanceof TucopRampError && err.code === 'amount_below_minimum'
      ? moneyOf((err.envelope as unknown as Record<string, unknown>)?.minimum)
      : undefined
  const minimumUsd = minimum && (minimum.asset ?? 'USDC') === 'USDC' ? minimum.amount : undefined
  return {
    code: errorCodeOf(err, 'quote_failed'),
    requestId: requestIdOf(err),
    ...(minimumUsd ? { minimumUsd } : {}),
  }
}

// The person's own level refused the operation: the screen explains it, it is
// not a failure to report.
function isClientLimitRefusal(err: unknown): boolean {
  return err instanceof TucopRampError && err.code === CLIENT_LIMIT_EXCEEDED
}

// Refusals already reported where they were read (person's limit, or the
// service as a whole).
function isReportedRefusal(err: unknown): boolean {
  return isClientLimitRefusal(err) || isServiceError(err)
}

function isQuoteRefusal(err: unknown): boolean {
  if (isClientLimitRefusal(err)) return true
  if (!(err instanceof TucopRampError) || isSessionError(err)) return false
  const status = err.httpStatus
  return status >= 400 && status < 500 && status !== 408 && status !== 429
}

function isSessionError(err: unknown): boolean {
  return (
    err instanceof TucopRampError &&
    (err.code === 'party_session_invalid' || err.code === 'party_session_required')
  )
}

// Returns a usable party session token, opening a new one with a wallet
// signature when there is none or it is about to expire. Throws when the
// wallet is missing or TuCOPRamp refuses.
export function* ensurePartySession(force = false) {
  const now = Math.floor(Date.now() / 1000)
  const existing = yield* select(bridgeRampSessionSelector)
  if (!force && existing && existing.expiresAt - now > SESSION_MIN_REMAINING_SECONDS) {
    return existing.token
  }
  const walletAddress = yield* select(walletAddressSelector)
  if (!walletAddress) {
    throw new Error('no_wallet')
  }
  const keychainAccounts: KeychainAccounts = yield* call(getKeychainAccounts)
  const session = yield* call(openWalletPartySession, walletAddress as Address, keychainAccounts)
  yield* put(
    sessionOpened({
      token: session.token,
      expiresAt: Math.floor(new Date(session.expires_at).getTime() / 1000),
      partyId: session.party_id,
    })
  )
  return session.token
}

// Runs a session-bound API call; on a session error it opens a fresh session
// once and retries, so a token that expired in the background is invisible
// to the caller.
function* withSession<T>(request: (token: string) => Promise<T>) {
  let token = yield* call(ensurePartySession)
  try {
    return yield* call(request, token)
  } catch (err) {
    if (!isSessionError(err)) throw err
    yield* put(sessionCleared())
    token = yield* call(ensurePartySession, true)
    return yield* call(request, token)
  }
}

export function* fetchPartySaga() {
  yield* put(partyLoading())
  try {
    const party = yield* withSession((token) => getParty(token))
    yield* put(partyLoaded(party))
  } catch (err) {
    if (err instanceof TucopRampError && err.code === 'party_required') {
      yield* put(partyNeedsOnboarding())
      return
    }
    Logger.warn(TAG, 'fetchParty failed', err)
    yield* put(partyFailed({ code: errorCodeOf(err, 'party_fetch_failed') }))
  }
}

// A hosted KYC / terms link lasts 30 minutes and opens once, so the stored
// party's link may be dead: read the party again and open the link it has
// now. A failed read leaves the party on its retry state and opens nothing.
export function* openPartyLinkSaga(action: PayloadAction<{ link: 'kyc' | 'tos' }>) {
  yield* call(fetchPartySaga)
  const party = yield* select(bridgeRampPartySelector)
  if (party.status !== 'loaded' || !party.value) return
  const url = party.value.links?.[action.payload.link]
  if (url) yield* put(openUrl(url, true))
}

// Creates (or links) the party for this wallet. TuCOPRamp answers with the
// party and its hosted KYC / TOS links; the screen shows them as pending.
export function* createPartySaga(
  action: PayloadAction<{ request: CreatePartyRequest; idempotencyKey: string }>
) {
  const { request, idempotencyKey } = action.payload
  // Never with an email the person has not proven with a code on this device.
  if (!isEmailVerified(request.email)) {
    yield* put(onboardingFailed({ code: 'email_not_verified_here' }))
    return
  }
  yield* put(onboardingSubmitting())
  try {
    const { party } = yield* withSession((token) => createParty(token, request, idempotencyKey))
    yield* put(partyLoaded(party))
  } catch (err) {
    Logger.warn(TAG, 'createParty failed', err)
    yield* put(
      onboardingFailed({
        code: errorCodeOf(err, 'party_create_failed'),
        requestId: requestIdOf(err),
      })
    )
  }
}

function* fetchDestinationsSaga() {
  yield* put(destinationsLoading())
  try {
    const destinations = yield* withSession((token) => listDestinations(token))
    yield* put(destinationsLoaded(destinations))
  } catch (err) {
    Logger.warn(TAG, 'fetchDestinations failed', err)
    yield* put(destinationsFailed({ code: errorCodeOf(err, 'destinations_fetch_failed') }))
  }
}

// Registers the user's own Bre-B key and follows it until the Bre-B
// directory has answered (verified or rejected).
export function* registerDestinationSaga(
  action: PayloadAction<{ breBKey: string; idempotencyKey: string }>
) {
  const { breBKey, idempotencyKey } = action.payload
  yield* put(destinationRegistering())
  let destination: Destination
  try {
    destination = yield* withSession((token) =>
      createFirstPartyDestination(token, breBKey, idempotencyKey)
    )
    yield* put(destinationUpdated(destination))
  } catch (err) {
    Logger.warn(TAG, 'registerDestination failed', err)
    yield* put(destinationRegisterFailed({ code: errorCodeOf(err, 'destination_create_failed') }))
    return
  }
  let attempts = 0
  while (destination.status === 'pending' && attempts < DESTINATION_POLL_MAX_ATTEMPTS) {
    yield* delay(DESTINATION_POLL_DELAY_MS)
    attempts++
    try {
      destination = yield* withSession((token) => getDestination(token, destination.id))
      yield* put(destinationUpdated(destination))
    } catch (err) {
      Logger.warn(TAG, 'getDestination failed, will retry', err)
    }
  }
  if (destination.status === 'pending') {
    Logger.warn(TAG, `destination ${destination.id} still pending after polling`)
    yield* put(destinationRegisterFailed({ code: 'verification_timeout' }))
  }
}

// The withdraw quote is only read for its rate, but the API still refuses one
// outside the per-operation range in dollars (422 amount_below_minimum under
// its minimum). So it is priced at twice the minimum, never past the middle of
// the range, at this swap's own pesos per dollar, and never under the
// address floor. This amount is the fallback when that rate is unknown.
const RATE_PROBE_COP = 400_000

export function withdrawQuoteCop(
  copmAmountIn: string | null,
  usdcMinOut: string,
  floorCop: BigNumber | null,
  range: UsdcRange
): BigNumber {
  const copPerUsd = new BigNumber(copmAmountIn ?? NaN)
    .shiftedBy(-COPM_DECIMALS)
    .dividedBy(usdcMinOut)
  const probeUsd = BigNumber.min(range.min * 2, (range.min + range.max) / 2)
  const cop =
    copPerUsd.isFinite() && copPerUsd.gt(0)
      ? probeUsd.times(copPerUsd).integerValue(BigNumber.ROUND_CEIL)
      : new BigNumber(RATE_PROBE_COP)
  return floorCop && floorCop.gt(cop) ? floorCop : cop
}

// COP Bridge should pay for `usdc` at the quote's rate, after TuCOP's fee.
// Whole pesos, rounded down: the user sees the least they will get.
export function estimateWithdrawCop(usdc: string, rate: string, feeBps: number): BigNumber {
  return new BigNumber(usdc)
    .times(rate)
    .times(new BigNumber(10_000 - feeBps).dividedBy(10_000))
    .integerValue(BigNumber.ROUND_FLOOR)
}

// Get (or create) the party's withdrawal address for the chosen key, note the
// payouts it already has, and price the swap's guaranteed USDC in COP. Nothing
// here moves money: the review step builds the swap to that address.
export function* startWithdrawSaga(action: PayloadAction<StartBridgeRampWithdrawPayload>) {
  const { destinationId, copmAmountIn, usdcMinOut, idempotencyKey, currency } = action.payload
  yield* put(withdrawCreating(currency ? { copmAmountIn, currency } : { copmAmountIn }))
  const walletAddress = yield* select(walletAddressSelector)
  if (!walletAddress) {
    yield* put(withdrawFailed({ code: 'no_wallet' }))
    return
  }
  if (!usdcInRange(usdcMinOut, usdcTierRange('withdraw'))) {
    yield* put(withdrawFailed({ code: 'amount_limit_exceeded' }))
    return
  }
  let withdrawal: Withdrawal
  try {
    const created = yield* withSession((token) =>
      createWithdrawal(token, { destination_id: destinationId }, `${idempotencyKey}-address`)
    )
    // A read lists the payouts already made from the address.
    withdrawal = yield* withSession((token) => getWithdrawal(token, created.id))
  } catch (err) {
    Logger.warn(TAG, 'withdrawal address failed', err)
    yield* put(
      withdrawFailed({ code: errorCodeOf(err, 'create_failed'), requestId: requestIdOf(err) })
    )
    if (!isReportedRefusal(err)) {
      captureBusinessError(err instanceof Error ? err : new Error(String(err)), {
        feature: 'bridgeramp',
        provider: 'bridge',
        action: 'withdrawal_create_failed',
        errorCode: errorCodeOf(err, 'create_failed'),
      })
    }
    return
  }
  if (withdrawal.status !== 'active') {
    yield* put(withdrawFailed({ code: 'withdrawal_disabled' }))
    return
  }
  const floorAmount = withdrawal.deposit.minimum_destination_amount?.amount
  const minCop = floorAmount ? new BigNumber(floorAmount) : null
  const quoteCop = withdrawQuoteCop(copmAmountIn, usdcMinOut, minCop, usdcTierRange('withdraw'))
  let quote
  try {
    quote = yield* withSession((token) =>
      createWithdrawQuote(
        token,
        {
          destination_id: destinationId,
          destination_amount: { amount: quoteCop.toFixed(2), asset: 'COP' },
        },
        `${idempotencyKey}-quote`
      )
    )
  } catch (err) {
    Logger.warn(TAG, 'withdraw quote failed', err)
    yield* put(withdrawFailed(withdrawQuoteFailure(err)))
    return
  }
  const estimatedCop = estimateWithdrawCop(usdcMinOut, quote.rate.value, withdrawal.fee_bps ?? 0)
  if (minCop && estimatedCop.isLessThan(minCop)) {
    yield* put(withdrawFailed({ code: 'amount_below_minimum' }))
    return
  }
  yield* put(
    withdrawReady({
      quote,
      withdrawal,
      estimatedCop: estimatedCop.toFixed(0),
      knownPayoutIds: (withdrawal.payouts ?? []).map((p) => p.id),
      // One per Continue press: the swap's flowId is `${withdrawal.id}:${attemptId}`.
      attemptId: idempotencyKey,
    })
  )
}

// Re-prices the withdrawal already on review. Only the quote changes: the address, the
// attempt and anything already sent stay as they are.
export function* refreshWithdrawQuoteSaga(
  action: PayloadAction<RefreshBridgeRampWithdrawQuotePayload>
) {
  const { usdcMinOut, idempotencyKey } = action.payload
  const withdraw = yield* select(bridgeRampWithdrawSelector)
  const withdrawal = withdraw.withdrawal
  if (withdraw.status !== 'review' || !withdrawal) return
  const floorAmount = withdrawal.deposit.minimum_destination_amount?.amount
  const minCop = floorAmount ? new BigNumber(floorAmount) : null
  const quoteCop = withdrawQuoteCop(
    withdraw.copmAmountIn,
    usdcMinOut,
    minCop,
    usdcTierRange('withdraw')
  )
  let quote
  try {
    quote = yield* withSession((token) =>
      createWithdrawQuote(
        token,
        {
          destination_id: withdrawal.destination_id,
          destination_amount: { amount: quoteCop.toFixed(2), asset: 'COP' },
        },
        `${idempotencyKey}-quote`
      )
    )
  } catch (err) {
    Logger.warn(TAG, 'withdraw requote failed', err)
    // A refusal (the person's limit, or the server rejecting the request) ends this withdrawal;
    // a network or server failure keeps the review on screen with a retry.
    const failed = withdrawQuoteFailure(err)
    yield* put(
      isQuoteRefusal(err)
        ? withdrawFailed(failed)
        : withdrawQuoteRefreshFailed({ code: failed.code, requestId: failed.requestId })
    )
    return
  }
  const estimatedCop = estimateWithdrawCop(usdcMinOut, quote.rate.value, withdrawal.fee_bps ?? 0)
  if (minCop && estimatedCop.isLessThan(minCop)) {
    yield* put(withdrawFailed({ code: 'amount_below_minimum' }))
    return
  }
  yield* put(withdrawQuoteRefreshed({ quote, estimatedCop: estimatedCop.toFixed(0) }))
}

// Attempts needed to cover the server-advertised settlement window plus a
// 5-minute cushion, never below the hardcoded floor. Exported for tests.
export function withdrawalPollMaxAttempts(settlementMaxMinutes: number | undefined): number {
  if (
    typeof settlementMaxMinutes !== 'number' ||
    !Number.isFinite(settlementMaxMinutes) ||
    settlementMaxMinutes <= 0
  ) {
    return WITHDRAWAL_POLL_MAX_ATTEMPTS
  }
  return Math.max(
    WITHDRAWAL_POLL_MAX_ATTEMPTS,
    Math.ceil(((settlementMaxMinutes + 5) * 60_000) / WITHDRAWAL_POLL_DELAY_MS)
  )
}

export function* pollWithdrawalSaga(action: PayloadAction<{ withdrawalId: string }>) {
  const { withdrawalId } = action.payload
  let attempts = 0
  let maxAttempts = WITHDRAWAL_POLL_MAX_ATTEMPTS
  while (attempts < maxAttempts) {
    try {
      const withdrawal = yield* withSession((token) => getWithdrawal(token, withdrawalId))
      // The server tells us how long a payout usually takes; stretch the
      // budget to cover it rather than abandoning a healthy payout.
      maxAttempts = withdrawalPollMaxAttempts(withdrawal.settlement_time?.max_minutes)
      const { knownPayoutIds } = yield* select(bridgeRampWithdrawSelector)
      // The newest payout that was not on the address before this swap.
      const payout = (withdrawal.payouts ?? []).find((p) => !knownPayoutIds.includes(p.id))
      if (payout) {
        yield* put(withdrawPayoutUpdated(payout))
        const outcome = payoutOutcome(payout)
        if (outcome !== 'processing') {
          if (outcome === 'failed') {
            captureBusinessError(new Error(`Bridge Ramp payout ${payout.status}`), {
              feature: 'bridgeramp',
              provider: 'bridge',
              action: 'withdrawal_not_completed',
              errorCode: payout.status,
            })
          }
          return
        }
      }
    } catch (err) {
      Logger.warn(TAG, 'getWithdrawal failed, will retry', err)
    }
    yield* delay(WITHDRAWAL_POLL_DELAY_MS)
    attempts++
  }
  Logger.warn(TAG, `pollWithdrawal gave up after ${attempts} attempts`)
  yield* put(withdrawPollTimedOut())
}

// The swap landed: if it went to the withdrawal address under review, the
// USDC is there and Bridge will pay it out.
export function* onSwapConfirmedSaga() {
  const withdraw = yield* select(bridgeRampWithdrawSelector)
  const swap = yield* select(bridgeRampSwapSelector)
  const deposit = withdraw.withdrawal?.deposit.address
  if (
    withdraw.status !== 'review' ||
    !withdraw.withdrawal ||
    !deposit ||
    swap.recipient?.toLowerCase() !== deposit.toLowerCase()
  ) {
    return
  }
  yield* put(withdrawAwaitingPayout())
  // Through the action so takeLatest keeps a single poll running, also when
  // the screen restarts polling on mount.
  yield* put(pollBridgeRampWithdrawal({ withdrawalId: withdraw.withdrawal.id }))
}

// The swap flowId for a withdrawal attempt: the address is reusable, so the
// attempt id keeps two withdrawals to the same key apart.
export function withdrawSwapFlowId(withdrawalId: string, attemptId: string | null): string {
  return attemptId ? `${withdrawalId}:${attemptId}` : withdrawalId
}

export const checkBridgeRampWithdrawSwap = createAction('bridgeramp/checkWithdrawSwap')

// "Consultar estado" after the withdraw swap was broadcast but not confirmed
// (receipt unknown, or the app restarted while waiting). Waits for that
// transaction only: no new quote or pricing is needed, and nothing is signed,
// so it works even after the swap landed and the COPm balance dropped.
export function* checkWithdrawSwapSaga() {
  yield* call(resumeWithdrawSaga, false)
}

export const finishBridgeRampWithdraw = createAction('bridgeramp/finishWithdraw')

// The pesos withdraw stopped between its swap and its transfer (the app
// closed, or the transfer could not go out): wait for the swap, then send
// the USDC on. Signs, so it runs behind the PIN.
export function* finishWithdrawSaga() {
  yield* call(resumeWithdrawSaga, true)
}

function* resumeWithdrawSaga(sendTransfer: boolean) {
  const withdraw = yield* select(bridgeRampWithdrawSelector)
  const swap = yield* select(bridgeRampSwapSelector)
  if (withdraw.status !== 'review' || !withdraw.withdrawal) return
  if (swap.status === 'submitting' || swap.status === 'broadcast') return
  if (withdraw.transferUsdc && withdraw.transferTxHash) {
    yield* call(
      sendUsdcToBridgeWithdrawalSaga,
      sendUsdcToBridgeWithdrawal({
        amount: withdraw.transferUsdc,
        waitOnly: { txHash: withdraw.transferTxHash },
      })
    )
    return
  }
  const viaWallet = !!withdraw.transferUsdc
  const walletAddress = viaWallet ? yield* select(walletAddressSelector) : null
  if (viaWallet && !walletAddress) return
  const flowId = withdrawSwapFlowId(withdraw.withdrawal.id, withdraw.attemptId)
  yield* call(
    executeBridgeRampSwapSaga,
    executeBridgeRampSwap({
      flowId,
      direction: 'copmToUsdc',
      amountIn: withdraw.copmAmountIn ?? ((swap.flowId === flowId && swap.amountIn) || '0'),
      quotedAmountOut: (swap.flowId === flowId && swap.quotedAmountOut) || '0',
      quotedAt: 0,
      recipient: viaWallet ? (walletAddress as Address) : withdraw.withdrawal.deposit.address,
      serializablePreparedTransactions: [],
      waitOnly: { swapTxHash: withdraw.swapTxHash },
      ...(sendTransfer && withdraw.transferUsdc ? { transferUsdc: withdraw.transferUsdc } : {}),
    })
  )
}

// ---------------------------------------------------------------------------
// On-ramp: convert the USDC Bridge delivered into COPm
// ---------------------------------------------------------------------------

export const convertBridgeDeposit = createAction<{
  // USDC in the user's wallet to convert, base units as a decimal string.
  usdcAmount: string
  // Stable per deposit so a retry after a crash reuses the same
  // sendPreparedTransactions idempotency record.
  flowId: string
}>('bridgeramp/convertDeposit')

// Below this (0.01 USDC) an increase is rounding or dust, not a Bridge payout
// worth a swap.
const MIN_DEPOSIT_USDC_BASE_UNITS = BigInt(10_000)

// Quotes USDC -> COPm for `amountIn` (our backend's route first, Mento's
// contracts last) and prices approve + swap back into the wallet.
function* quoteAndPrepareConversion(
  amountIn: bigint,
  walletAddress: Address,
  tokens: DepositRouteTokens
) {
  const quote = yield* call(quoteDepositConversionRoute, walletAddress, amountIn, tokens)
  const prepared = yield* call(prepareBridgeRampCalls, {
    calls: quote.calls,
    from: walletAddress,
    spendToken: tokens.usdcToken,
    spendTokenAmount: quote.amountIn,
    feeCurrencies: tokens.feeCurrencies,
    swapGas: quote.swapGas,
    swapEstimatedGasUse: quote.swapEstimatedGasUse,
  })
  return { quote, prepared }
}

export async function fetchUsdcAllowanceOnChain(owner: Address, spender: Address): Promise<bigint> {
  return publicClient[networkIdToNetwork[NetworkId['celo-mainnet']]].readContract({
    address: USDC_ADDRESS_CELO,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [owner, spender],
  })
}

// Bridge pays the on-ramp in USDC to the user's own wallet; the user wanted
// COPm. This quotes USDC -> COPm (backend route, then Mento), prices approve +
// swap back into the same wallet and hands them to executeBridgeRampSwapSaga.
// Everything that can fail before signing fails closed with the USDC untouched.
//
// Only the deposit is converted: the USDC balance is read again right before
// signing and the amount never goes past balance minus the pre-deposit
// baseline, so USDC the user already had is not touched.
//
// When USDC is the only fee currency the wallet can use, converting the
// whole deposit leaves nothing for gas: prepareTransactions then proposes a
// smaller amount (balance minus the fee) and that is what gets converted.
export function* convertBridgeDepositSaga(
  action: PayloadAction<{ usdcAmount: string; flowId: string }>
) {
  const { usdcAmount, flowId } = action.payload
  const walletAddress = yield* select(walletAddressSelector)
  if (!walletAddress) {
    yield* put(swapFailed({ code: 'broadcast_failed', flowId }))
    return
  }
  const logFlowId = sentLogFlowId(flowId)
  // The conversion was already broadcast (receipt unknown, or the app closed
  // while waiting): only wait for it, whatever the market does now.
  const alreadySent = yield* select(findRecordByIndexSelector, logFlowId, SWAP_TX_INDEX)
  if (alreadySent && alreadySent.status !== 'failed') {
    const swap = yield* select(bridgeRampSwapSelector)
    yield* call(
      executeBridgeRampSwapSaga,
      executeBridgeRampSwap({
        flowId,
        direction: 'usdcToCopm',
        amountIn: (swap.flowId === flowId && swap.amountIn) || usdcAmount,
        quotedAmountOut: (swap.flowId === flowId && swap.quotedAmountOut) || '0',
        quotedAt: 0,
        recipient: walletAddress as Address,
        serializablePreparedTransactions: [],
      })
    )
    return
  }
  const networkId = NetworkId['celo-mainnet']
  const tokensById = yield* select(tokensByIdSelector, [networkId])
  const usdcToken = tokensById[networkConfig.usdcTokenId]
  const copmToken = tokensById[networkConfig.copmTokenId]
  const feeCurrencies = yield* select(feeCurrenciesSelector, networkId)
  if (!usdcToken || !copmToken) {
    yield* put(swapFailed({ code: 'broadcast_failed', flowId }))
    captureBusinessError(new Error('token info missing for deposit conversion'), {
      feature: 'bridgeramp',
      provider: 'internal',
      action: 'deposit_conversion_no_token',
    })
    return
  }
  const referencePrices = yield* select(swapReferencePricesSelector)
  const tokens: DepositRouteTokens = { usdcToken, copmToken, feeCurrencies, referencePrices }
  let route: 'backend' | 'mento' | undefined
  let provider: string | undefined
  try {
    const balance = yield* readUsdcBalance()
    if (balance === null) {
      Logger.warn(TAG, 'deposit conversion: USDC balance unknown, nothing signed')
      yield* put(swapFailed({ code: 'broadcast_failed', flowId }))
      return
    }
    const deposit = yield* select(bridgeRampDepositSelector)
    const baseline = BigInt(deposit.usdcBaseline ?? '0')
    const fromDeposit = balance > baseline ? balance - baseline : BigInt(0)
    const requested = BigInt(usdcAmount) < fromDeposit ? BigInt(usdcAmount) : fromDeposit
    if (requested < MIN_DEPOSIT_USDC_BASE_UNITS) {
      Logger.warn(TAG, `deposit conversion: only ${fromDeposit} of the deposit is left`)
      yield* put(swapFailed({ code: 'broadcast_failed', flowId }))
      return
    }
    if (requested < BigInt(usdcAmount)) {
      yield* put(depositConvertAmountAdjusted({ flowId, usdcAmount: requested.toString() }))
    }
    let { quote, prepared } = yield* call(
      quoteAndPrepareConversion,
      requested,
      walletAddress as Address,
      tokens
    )
    if (prepared.type === 'need-decrease-spend-amount-for-gas') {
      // decreasedSpendAmount is whole USDC: the balance less the fee.
      const proposed = BigInt(
        prepared.decreasedSpendAmount
          .shiftedBy(USDC_DECIMALS)
          .integerValue(BigNumber.ROUND_FLOOR)
          .toFixed(0)
      )
      const reduced = proposed < requested ? proposed : requested
      if (reduced >= MIN_DEPOSIT_USDC_BASE_UNITS && reduced < requested) {
        Logger.info(TAG, `deposit conversion leaves room for gas: ${reduced} of ${requested}`)
        ;({ quote, prepared } = yield* call(
          quoteAndPrepareConversion,
          reduced,
          walletAddress as Address,
          tokens
        ))
        if (prepared.type === 'possible') {
          yield* put(depositConvertAmountAdjusted({ flowId, usdcAmount: reduced.toString() }))
        }
      }
    }
    route = quote.route
    provider = quote.provider
    if (prepared.type !== 'possible') {
      Logger.warn(TAG, `deposit conversion cannot pay gas: ${prepared.type}`)
      yield* put(swapFailed({ code: 'insufficient_gas', flowId }))
      return
    }
    // An approve from an earlier try (the app closed before the swap went
    // out) is reused only when it still covers this quote's router; for
    // another router or amount the log is cleared and a new one is signed.
    const approveRecord = yield* select(findRecordByIndexSelector, logFlowId, 0)
    if (approveRecord) {
      const allowance = yield* call(
        fetchUsdcAllowanceOnChain,
        walletAddress as Address,
        quote.router
      )
      // A logged swap may have spent the approve: never clear its record.
      if (!alreadySent && (allowance < quote.amountIn || approveRecord.status === 'failed')) {
        yield* put(clearFlow({ flowId: logFlowId }))
      }
    }
    yield* call(
      executeBridgeRampSwapSaga,
      executeBridgeRampSwap({
        flowId,
        direction: 'usdcToCopm',
        amountIn: quote.amountIn.toString(),
        quotedAmountOut: quote.amountOut.toString(),
        quotedAt: quote.quotedAt,
        recipient: walletAddress as Address,
        serializablePreparedTransactions: getSerializablePreparedTransactions(
          prepared.transactions
        ),
        route: quote.route,
        provider: quote.provider,
        minReceived: quote.route === 'backend' ? quote.minOut.toString() : undefined,
        ...(quote.permit2 && { permit2: quote.permit2 }),
      })
    )
  } catch (err) {
    if (err instanceof MentoOracleUnavailableError) {
      // Neither route can price COPm now. The USDC stays in the wallet and
      // `pending` stays set; the user can retry or keep the Dolares.
      Logger.info(TAG, 'deposit conversion: no route prices COPm now')
      yield* put(swapFailed({ code: 'market_closed', flowId }))
      return
    }
    Logger.warn(TAG, 'deposit conversion failed before signing', err)
    yield* put(swapFailed({ code: 'broadcast_failed', flowId }))
    captureBusinessError(err instanceof Error ? err : new Error(String(err)), {
      feature: 'bridgeramp',
      provider: route === 'mento' ? 'mento' : provider === 'squid' ? 'squid' : 'internal',
      action: 'deposit_conversion_prepare_failed',
      extra: { route, swapProvider: provider },
    })
  }
}

// ---------------------------------------------------------------------------
// On-ramp: deposit account and arrival detection
// ---------------------------------------------------------------------------

export const startBridgeRampDeposit = createAction('bridgeramp/startDeposit')
export const checkBridgeRampDeposit = createAction('bridgeramp/checkDeposit')
export const retryBridgeRampDepositConversion = createAction('bridgeramp/retryDepositConversion')
export const keepBridgeRampDepositInUsdc = createAction('bridgeramp/keepDepositInUsdc')

// USDC that shows up later than this after the deposit instructions were last
// on screen is not treated as a ramp payout (a transfer from someone, a swap
// to USDC...): the baseline moves to it instead of converting it.
export const DEPOSIT_WINDOW_MS = 2 * 60 * 60 * 1000
// After a conversion settles, increases are ignored until an on-chain read
// at or below the new baseline shows the node caught up with the swap, or
// this long has passed.
export const SETTLE_GUARD_MS = 5 * 60 * 1000

// The wallet's USDC balance in base units, read on-chain (the token store
// refreshes on its own schedule and can still show USDC a swap already
// spent). Null when it cannot be read.
export async function fetchUsdcBalanceOnChain(walletAddress: Address): Promise<bigint | null> {
  try {
    return await publicClient[networkIdToNetwork[NetworkId['celo-mainnet']]].readContract({
      address: USDC_ADDRESS_CELO,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [walletAddress],
    })
  } catch (err) {
    Logger.warn(TAG, 'USDC balance read failed', err)
    return null
  }
}

// A stuck RPC must not hold the deposit worker: taps queue behind it.
export const USDC_BALANCE_READ_TIMEOUT_MS = 10_000

function* readUsdcBalance(): Generator<unknown, bigint | null, any> {
  const walletAddress = yield* select(walletAddressSelector)
  if (!walletAddress) return null
  const { balance } = yield* race({
    balance: call(fetchUsdcBalanceOnChain, walletAddress as Address),
    timeout: call(sleep, USDC_BALANCE_READ_TIMEOUT_MS),
  })
  if (balance === undefined) {
    Logger.warn(TAG, 'USDC balance read timed out')
    return null
  }
  return balance
}

// Asks TuCOPRamp for the virtual account the user pays (create or return;
// a new idempotency key per start: TuCOPRamp returns the same account for the
// same wallet, and a key is tied to the party session and stores 4xx answers,
// so a fixed per-wallet key would replay an old refusal or answer
// idempotency_key_reuse from the next session)
// and records the USDC balance the arrival check compares against.
// Deposit error code for a PIN the user closed while asking for the key.
export const DEPOSIT_PIN_CANCELLED = 'pin_cancelled'
// Top-up is not open for this wallet right now: asking again at once gets the same answer.
export const DEPOSIT_UNAVAILABLE_CODES = ['deposit_use_required']

export function* startDepositSaga() {
  yield* put(depositCreating())
  const walletAddress = yield* select(walletAddressSelector)
  if (!walletAddress) {
    yield* put(depositFailed({ code: 'no_wallet' }))
    return
  }
  const balance = yield* readUsdcBalance()
  try {
    const account = yield* withSession((token) =>
      createDepositAccount(token, { wallet_address: walletAddress as Address }, uuidv4())
    )
    // Unknown balance: leave the baseline unset rather than 0, or the whole
    // existing USDC balance would read as a deposit. checkDepositSaga sets it.
    yield* put(
      depositReady({
        account,
        usdcBaseline: balance === null ? null : balance.toString(),
        at: Date.now(),
      })
    )
  } catch (err) {
    const code = errorCodeOf(err, 'create_failed')
    yield* put(depositFailed({ code, requestId: requestIdOf(err) }))
    if (DEPOSIT_UNAVAILABLE_CODES.includes(code)) {
      // An expected refusal: only the code goes out, never the server's text.
      Logger.warn(TAG, 'deposit account unavailable', code)
      captureBusinessError(new Error(code), {
        feature: 'bridgeramp',
        provider: 'bridge',
        action: 'deposit_account_failed',
        errorCode: code,
      })
    } else {
      Logger.warn(TAG, 'deposit account failed', err)
      if (!isReportedRefusal(err)) {
        captureBusinessError(err instanceof Error ? err : new Error(String(err)), {
          feature: 'bridgeramp',
          provider: 'bridge',
          action: 'deposit_account_failed',
          errorCode: code,
        })
      }
    }
  }
}

// Runs convertBridgeDepositSaga for the pending USDC and, once the swap
// confirms, moves the baseline to what is left so the next deposit starts
// clean. A failed swap leaves `pending` in place for a retry. `converting`
// is set for the whole run so the screen hides retry / keep meanwhile.
function* convertPendingDeposit() {
  const deposit = yield* select(bridgeRampDepositSelector)
  if (!deposit.pending) return
  const { flowId, usdcAmount } = deposit.pending
  yield* put(depositConverting({ converting: true }))
  try {
    yield* call(
      convertBridgeDepositSaga,
      convertBridgeDeposit({ usdcAmount: deposit.pending.convertAmount ?? usdcAmount, flowId })
    )
    const swap = yield* select(bridgeRampSwapSelector)
    if (swap.status === 'confirmed' && swap.flowId === flowId) {
      const after = yield* select(bridgeRampDepositSelector)
      const converted = BigInt(after.pending?.convertAmount ?? usdcAmount)
      const before = BigInt(deposit.usdcBaseline ?? '0')
      // What should be left: the old baseline plus the part of the deposit
      // that paid for gas instead of being converted. A node that has not
      // caught up with the swap still shows the converted USDC, so never go
      // above that; gas paid in USDC (or anything that left meanwhile) puts
      // the real balance below it, and then the real balance wins.
      const expected = before + BigInt(usdcAmount) - converted
      const balance = yield* readUsdcBalance()
      const settled = balance !== null && balance < expected ? balance : expected
      yield* put(
        depositSettled({
          usdcBaseline: settled.toString(),
          at: Date.now(),
          done: {
            usdcAmount: converted.toString(),
            copmAmount: swap.quotedAmountOut,
            txHash: swap.swapTxHash,
            arrivedAt: after.pending?.detectedAt ?? deposit.pending.detectedAt ?? null,
          },
        })
      )
    }
  } finally {
    yield* put(depositConverting({ converting: false }))
  }
}

// Called while the deposit screens are open (every refresh) and when Inicio or
// Movimientos gain focus: on-chain USDC above the baseline, within the deposit
// window, is the ramp's payout. It is only marked pending here: this check runs
// unattended and never signs. The user converts it with a tap (withPin).
export function* checkDepositSaga() {
  const deposit = yield* select(bridgeRampDepositSelector)
  if (deposit.status !== 'ready' || deposit.converting) return
  const swap = yield* select(bridgeRampSwapSelector)
  if (swap.status === 'submitting' || swap.status === 'broadcast') return
  if (deposit.pending) {
    // Only a conversion that was already broadcast (app closed while waiting
    // for the receipt) is finished here: that only waits and signs nothing.
    // Anything else waits for the user's tap.
    const sent = yield* select(
      findRecordByIndexSelector,
      sentLogFlowId(deposit.pending.flowId),
      SWAP_TX_INDEX
    )
    if (sent && sent.status !== 'failed') {
      yield* call(convertPendingDeposit)
    }
    return
  }
  const balance = yield* readUsdcBalance()
  // Never compare against a balance we do not know.
  if (balance === null) return
  const now = Date.now()
  if (
    deposit.usdcBaseline === null ||
    deposit.instructionsShownAt === null ||
    now - deposit.instructionsShownAt > DEPOSIT_WINDOW_MS
  ) {
    // First check, or the instructions have not been on screen for too
    // long: whatever USDC is there now is not a payout we are waiting for.
    yield* put(depositRebaselined({ usdcBaseline: balance.toString(), at: now }))
    return
  }
  yield* put(depositInstructionsSeen({ at: now }))
  const baseline = BigInt(deposit.usdcBaseline)
  if (balance <= baseline) {
    if (deposit.settledAt !== null) {
      yield* put(depositSettleGuardCleared())
    }
    if (balance < baseline) {
      // USDC left the wallet (spent, sent, gas): follow it down so the next
      // deposit is measured from what is really there.
      yield* put(depositBaselineUpdated({ usdcBaseline: balance.toString() }))
    }
    return
  }
  if (deposit.settledAt !== null && now - deposit.settledAt < SETTLE_GUARD_MS) {
    // Still the USDC the last conversion spent, as seen by a node that has
    // not caught up: never convert it twice.
    return
  }
  const delta = balance - baseline
  if (delta < MIN_DEPOSIT_USDC_BASE_UNITS) return
  Logger.info(TAG, `deposit detected: ${delta.toString()} USDC base units above baseline`)
  if (deposit.receive === 'dollars') {
    yield* put(
      depositArrivedInDollars({
        usdcAmount: delta.toString(),
        usdcBaseline: balance.toString(),
        at: now,
      })
    )
    return
  }
  yield* put(
    depositDetected({
      usdcAmount: delta.toString(),
      flowId: `dep-${deposit.account?.id ?? 'unknown'}-${now}`,
      detectedAt: now,
    })
  )
}

export function* retryDepositConversionSaga() {
  const deposit = yield* select(bridgeRampDepositSelector)
  if (!deposit.pending || deposit.converting) return
  yield* call(convertPendingDeposit)
}

// "Dejar en Dolares": the pending deposit stays as USDC. The baseline moves
// past it (old baseline plus the deposit, or the real balance when that is
// lower) so it is never counted again, while a second deposit that landed in
// the meantime still reads as an increase on the next check.
export function* keepDepositInUsdcSaga() {
  const deposit = yield* select(bridgeRampDepositSelector)
  if (!deposit.pending || deposit.converting) return
  const swap = yield* select(bridgeRampSwapSelector)
  if (
    swap.flowId === deposit.pending.flowId &&
    (swap.status === 'submitting' || swap.status === 'broadcast')
  ) {
    return
  }
  const expected = BigInt(deposit.usdcBaseline ?? '0') + BigInt(deposit.pending.usdcAmount)
  const balance = yield* readUsdcBalance()
  const kept = balance !== null && balance < expected ? balance : expected
  yield* put(depositKept({ usdcBaseline: kept.toString() }))
}

function* convertDepositPinReason() {
  const deposit = yield* select(bridgeRampDepositSelector)
  if (!deposit.pending) return undefined
  const usdc = new BigNumber(deposit.pending.usdcAmount).shiftedBy(-USDC_DECIMALS)
  return i18n.t('pinReason.convert', { amount: usdLabel(usdc) })
}

const retryDepositConversionWithPin = withPin(retryDepositConversionSaga, {
  reason: convertDepositPinReason,
})

// Arrival checks, the user's convert tap and "keep in USDC" share one worker,
// so two conversions can never be quoted or signed at the same time under the
// same flowId. The convert tap signs, so it asks for the PIN first (the user
// may come back hours later with a locked wallet); a cancelled PIN leaves the
// deposit pending.
export function* depositWorkerSaga(action: { type: string }) {
  if (action.type === retryBridgeRampDepositConversion.type) {
    yield* call(retryDepositConversionWithPin, action)
  } else if (action.type === keepBridgeRampDepositInUsdc.type) {
    yield* call(keepDepositInUsdcSaga)
  } else {
    yield* call(checkDepositSaga)
  }
}

// One deposit job at a time. A user tap (convert, keep) that lands while a background
// arrival check runs waits for that check and then runs: it is never dropped. A tap during
// another tap, or a check while anything runs, is dropped (double taps, periodic ticks).
export function* depositQueueSaga() {
  let task: Task | undefined
  let taskIsUserTap = false
  while (true) {
    const action = yield* take([
      checkBridgeRampDeposit.type,
      retryBridgeRampDepositConversion.type,
      keepBridgeRampDepositInUsdc.type,
    ])
    const userTap = action.type !== checkBridgeRampDeposit.type
    if (task?.isRunning()) {
      if (!userTap || taskIsUserTap) continue
      yield* join(task)
    }
    task = yield* fork(depositWorkerSaga, action)
    taskIsUserTap = userTap
  }
}

// The PIN screen says how much money leaves the wallet. A wait-only check signs nothing.
export function swapPinReason(action: PayloadAction<ExecuteBridgeRampSwapPayload>) {
  const { direction, amountIn, waitOnly } = action.payload
  if (waitOnly) return undefined
  const whole = new BigNumber(amountIn).shiftedBy(
    direction === 'copmToUsdc' ? -COPM_DECIMALS : -USDC_DECIMALS
  )
  return direction === 'copmToUsdc'
    ? i18n.t('pinReason.withdraw', { amount: copLabel(whole) })
    : i18n.t('pinReason.convert', { amount: usdLabel(whole) })
}

function* finishWithdrawPinReason() {
  const withdraw = yield* select(bridgeRampWithdrawSelector)
  if (!withdraw.transferUsdc) return undefined
  const usdc = new BigNumber(withdraw.transferUsdc).shiftedBy(-USDC_DECIMALS)
  return i18n.t('pinReason.withdraw', { amount: usdLabel(usdc) })
}

export function usdcSendPinReason(action: PayloadAction<SendUsdcToBridgeWithdrawalPayload>) {
  if (action.payload.waitOnly) return undefined
  const usdc = new BigNumber(action.payload.amount).shiftedBy(-USDC_DECIMALS)
  return i18n.t('pinReason.withdraw', { amount: usdLabel(usdc) })
}

export function* bridgeRampSaga() {
  yield* takeLeading(
    startBridgeRampDeposit.type,
    withPin(startDepositSaga, {
      reason: () => i18n.t('bridgeramp.v5.key.pinReason'),
      // Without this the key screen would wait on a spinner with no way out.
      *onCancel() {
        yield* put(depositFailed({ code: DEPOSIT_PIN_CANCELLED }))
      },
    })
  )
  yield* fork(depositQueueSaga)
  yield* takeLeading(
    executeBridgeRampSwap.type,
    withPin(executeBridgeRampSwapSaga, { reason: swapPinReason })
  )
  yield* takeLeading(checkBridgeRampWithdrawSwap.type, checkWithdrawSwapSaga)
  yield* takeLeading(
    finishBridgeRampWithdraw.type,
    withPin(finishWithdrawSaga, { reason: finishWithdrawPinReason })
  )
  yield* takeLatest(fetchBridgeRampParty.type, fetchPartySaga)
  yield* takeLeading(openBridgeRampPartyLink.type, openPartyLinkSaga)
  yield* takeLatest(fetchBridgeRampDestinations.type, fetchDestinationsSaga)
  yield* takeLeading(
    createBridgeRampParty.type,
    withPin(createPartySaga, { reason: () => i18n.t('bridgeramp.onboarding.pinReason') })
  )
  yield* takeLeading(registerBridgeRampDestination.type, withPin(registerDestinationSaga))
  yield* takeLeading(startBridgeRampWithdraw.type, withPin(startWithdrawSaga))
  yield* takeLeading(refreshBridgeRampWithdrawQuote.type, withPin(refreshWithdrawQuoteSaga))
  yield* takeLeading(
    sendUsdcToBridgeWithdrawal.type,
    withPin(sendUsdcToBridgeWithdrawalSaga, { reason: usdcSendPinReason })
  )
  yield* takeLatest(pollBridgeRampWithdrawal.type, pollWithdrawalSaga)
  yield* takeEvery(swapConfirmed.type, onSwapConfirmedSaga)
  // An accepted loss lasts only for the withdrawal it was accepted in.
  yield* takeEvery(withdrawReset.type, forgetRampLosses)
  yield* takeLeading(AccountActions.CLEAR_STORED_ACCOUNT, revokeBridgeRampSessionSaga)
}
