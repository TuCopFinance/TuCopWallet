import { createAction, PayloadAction } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { Address, Hex, TransactionReceipt } from 'viem'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { FiatExchangeEvents } from 'src/analytics/Events'
import { PayPayoutOutcome, PaySendFailedStep } from 'src/analytics/Properties'
import { trackTxConfirmed, trackTxPending } from 'src/analytics/txTiming'
import { Destination } from 'src/bridgeramp/api'
import { moneyOf } from 'src/bridgeramp/money'
import { usdLabel } from 'src/bridgeramp/display'
import i18n from 'src/i18n'
import { USDC_ADDRESS_CELO, USDC_DECIMALS } from 'src/bridgeramp/mentoRouter'
import {
  Payment,
  PayQuote,
  cancelPayment,
  confirmPayDestination,
  createPayQuote,
  createPayment,
  createThirdPartyDestination,
  getPayDestination,
  getPayment,
  paymentOutcome,
  quoteUsdcToSend,
} from 'src/bridgeramp/pay/api'
import {
  PayError,
  PayErrorScope,
  PayFunding,
  getPayState,
  resetPayState,
  updatePayState,
} from 'src/bridgeramp/pay/store'
import { usdcInRange, usdcTierRange } from 'src/bridgeramp/limits'
import { ensurePartySession } from 'src/bridgeramp/saga'
import { bridgeRampPendingPaymentSelector } from 'src/bridgeramp/selectors'
import {
  payeeSaved,
  payPendingCleared,
  payPendingSaved,
  payRecordDropped,
  payPendingTxHash,
  sessionCleared,
} from 'src/bridgeramp/slice'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import {
  COPM_SWAP_FEE_BUFFER_USDC,
  CopmSwapError,
  CopmSwapErrorCode,
  CopmToUsdcPlan,
  COPM_TO_USDC_SLIPPAGE_PERCENTAGE,
  copmInOfRefusal,
  quoteCopmForExactUsdc,
  usdcReceivedInReceipt,
} from 'src/swap/copmToExactUsdc'
import { fillPermit2Swap } from 'src/swap/permit2SwapCall'
import { isPriceRefusal, isSwapQuoteGuardError, lossOffer } from 'src/swap/quoteGuards'
import { RampPriceRefusal, rampPriceRefusal } from 'src/bridgeramp/priceRefusal'
import { isServiceErrorCode } from 'src/tucopramp/serviceErrors'
import { feeCurrenciesSelector, tokensByIdSelector } from 'src/tokens/selectors'
import { TokenBalanceWithAddress } from 'src/tokens/slice'
import { BaseStandbyTransaction } from 'src/transactions/slice'
import { NetworkId, TokenTransactionTypeV2, newTransactionContext } from 'src/transactions/types'
import { CLIENT_LIMIT_EXCEEDED, parseClientLimitError } from 'src/tucopramp/clientLimitErrors'
import { TucopRampError } from 'src/tucopramp/types'
import { errorNameOnly } from 'src/utils/errorNameOnly'
import Logger from 'src/utils/Logger'
import { publicClient } from 'src/viem'
import { withLiveSpendBalances } from 'src/viem/feeCurrencyAtSend'
import { prepareERC20TransferTransaction } from 'src/viem/prepareTransactions'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { sendPreparedTransactions } from 'src/viem/saga'
import {
  clearFlow,
  findRecordByIndexSelector,
  sentLogByFlowSelector,
} from 'src/viem/sentTransactionLog'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { withPin } from 'src/tucopramp/pinSaga'
import { call, delay, put, select, takeLeading } from 'typed-redux-saga'
import { swapReferencePricesSelector } from 'src/swap/referencePrices'

const TAG = 'bridgeramp/pay/saga'

// Reference amount for the estimate quote: well inside the per-payment range
// so the quote is not refused for its size. Only its rate is used.
const ESTIMATE_REFERENCE_COP = '100000.00'

const DESTINATION_POLL_DELAY_MS = 5_000
// The directory usually answers in a minute but can take up to ~10; the docs
// ask not to give up early. 144 x 5 s = 12 minutes.
const DESTINATION_POLL_MAX_ATTEMPTS = 144
const PAYMENT_POLL_DELAY_MS = 15_000
// Detection takes ~15 minutes after the USDC land, settlement 15-30 more.
const PAYMENT_DETECTION_MINUTES = 15
const PAYMENT_POLL_CUSHION_MINUTES = 10
const PAYMENT_POLL_MIN_ATTEMPTS = 220
// A pending payment older than this is not tracked again: the person gets
// the support path with the payment id instead of another long poll.
export const PENDING_PAYMENT_MAX_AGE_MS = 2 * 60 * 60 * 1000
// The deposit amount may move while the payment awaits funds; never send more
// than this over what the user reviewed.
const DEPOSIT_AMOUNT_TOLERANCE = new BigNumber('0.005')

// Codes on POST /payments that are about the quote or the destination, not
// about another payment being open.
const KNOWN_PAYMENT_CONFLICTS = new Set([
  'quote_expired',
  'quote_already_used',
  'destination_not_verified',
  'destination_not_confirmed',
  'party_not_verified',
  'idempotency_in_progress',
  'deposit_in_flight',
  'client_limit_exceeded',
])

export const payRegisterRecipient = createAction<{
  breBKey: string
  ownerName: string
  idempotencyKey: string
}>('bridgeRampPay/registerRecipient')
export const payConfirmRecipient = createAction<{ idempotencyKey: string }>(
  'bridgeRampPay/confirmRecipient'
)
export const payRequestQuote = createAction<{
  // Whole dollars typed by the user, decimal string.
  usdc: string
  idempotencyKey: string
}>('bridgeRampPay/requestQuote')
export const paySend = createAction<{ idempotencyKey: string }>('bridgeRampPay/send')
export const payPoll = createAction<{ paymentId: string; createdAt?: number }>('bridgeRampPay/poll')
// Back out before sending: cancel a payment that was opened but not funded.
export const payAbandon = createAction('bridgeRampPay/abandon')
// Pick up a payment that was in flight when the app was killed.
export const payResume = createAction('bridgeRampPay/resume')

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function normalizeBreBKey(input: string): string {
  return input.trim().replace(/\s+/g, '').toLowerCase()
}

// At least two words and five characters, as the directory asks.
export function isValidOwnerName(input: string): boolean {
  const name = input.trim().replace(/\s+/g, ' ')
  return name.length >= 5 && name.split(' ').length >= 2
}

// COP received per USDC sent, fees included.
export function effectiveRateFromQuote(quote: PayQuote): string | null {
  const cop = new BigNumber(quote.destination_amount.amount)
  const usdc = new BigNumber(quoteUsdcToSend(quote))
  if (!cop.isFinite() || !usdc.isFinite() || usdc.lte(0)) return null
  return cop.dividedBy(usdc).toFixed()
}

// COP to ask the quote for so that the user sends about `usdc`. Rounded down
// to whole pesos so the quote never asks for more than the user typed.
export function copForUsdc(usdc: string, effectiveRate: string): string {
  return new BigNumber(usdc).times(effectiveRate).integerValue(BigNumber.ROUND_FLOOR).toFixed(2)
}

function isQuoteExpired(quote: Pick<PayQuote, 'expires_at'>, nowMs = Date.now()): boolean {
  return new Date(quote.expires_at).getTime() <= nowMs
}

function payFlowId(paymentId: string): string {
  return `bridgeramppay-${paymentId}`
}

// The COPm -> USDC swap that funds a payment paid in pesos. Its sent-tx record
// (persisted) is what tells a restart that the swap already went out.
function paySwapFlowId(paymentId: string): string {
  return `bridgeramppay-copm-${paymentId}`
}

const SWAP_RECEIPT_TIMEOUT_MS = 60_000
const SWAP_RECEIPT_ATTEMPTS = 3

export function paymentPollMaxAttempts(settlementMaxMinutes: number | undefined): number {
  if (
    typeof settlementMaxMinutes !== 'number' ||
    !Number.isFinite(settlementMaxMinutes) ||
    settlementMaxMinutes <= 0
  ) {
    return PAYMENT_POLL_MIN_ATTEMPTS
  }
  const minutes = settlementMaxMinutes + PAYMENT_DETECTION_MINUTES + PAYMENT_POLL_CUSHION_MINUTES
  return Math.max(PAYMENT_POLL_MIN_ATTEMPTS, Math.ceil((minutes * 60_000) / PAYMENT_POLL_DELAY_MS))
}

function envelopeValue(err: TucopRampError, key: string): unknown {
  const value = (err.envelope as unknown as Record<string, unknown>)?.[key]
  return value === null ? undefined : value
}

function envelopeField(err: TucopRampError, key: string): string | undefined {
  const value = envelopeValue(err, key)
  return value === undefined || typeof value === 'object' ? undefined : String(value)
}

// Maps an API failure to what the screen shows. Branches on `code` only.
export function toPayError(err: unknown, scope: PayErrorScope, fallback: string): PayError {
  if (!(err instanceof TucopRampError)) {
    return { scope, code: fallback }
  }
  let code = err.code
  if (scope === 'payment' && err.httpStatus === 409 && !KNOWN_PAYMENT_CONFLICTS.has(code)) {
    // The docs allow one open payment per payer but do not name the code.
    code = 'open_payment'
  }
  if (code === 'quote_already_used') code = 'quote_expired'
  if (code.startsWith('rate_limited')) code = 'rate_limited'
  const limit = moneyOf(envelopeValue(err, 'limit') ?? envelopeValue(err, 'minimum'))
  return {
    scope,
    code,
    requestId: err.request_id,
    check: envelopeField(err, 'check'),
    limit: limit?.amount,
    ...(limit?.asset ? { limitAsset: limit.asset } : {}),
    ...(code === CLIENT_LIMIT_EXCEEDED ? { clientLimit: parseClientLimitError(err.envelope) } : {}),
  }
}

function isSessionError(err: unknown): boolean {
  return (
    err instanceof TucopRampError &&
    (err.code === 'party_session_invalid' || err.code === 'party_session_required')
  )
}

function isNotEnabled(err: unknown): boolean {
  return err instanceof TucopRampError && err.code === 'product_not_enabled'
}

function isLimitError(err: unknown): boolean {
  return (
    err instanceof TucopRampError &&
    (err.code === CLIENT_LIMIT_EXCEEDED || err.code === 'pay_limit_exceeded')
  )
}

// Refusals the screen explains to the user: not bugs, so not sent to Sentry.
function isExpectedRefusal(code: string): boolean {
  return (
    code === CLIENT_LIMIT_EXCEEDED ||
    code === 'pay_limit_exceeded' ||
    code === 'product_not_enabled' ||
    code === 'rate_limited' ||
    code === 'quote_expired' ||
    code === 'open_payment'
  )
}

// Same as the ramp's withSession: one fresh session and retry on a session
// error, so a token that expired in the background is invisible here.
function* withPaySession<T>(request: (token: string) => Promise<T>) {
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

// Name and code only: API and viem messages can carry the key, the recipient
// or request arguments.
function report(err: unknown, action: string, errorCode: string) {
  // Service-wide refusals were reported where the response was read.
  if (isServiceErrorCode(errorCode)) return
  const reported = new Error(`${action}: ${errorCode}`)
  reported.name = errorNameOnly(err)
  captureBusinessError(reported, {
    feature: 'bridgeramp',
    provider: 'bridge',
    action,
    errorCode,
    extra: { service: 'pay' },
  })
}

function trackSendFailed(step: PaySendFailedStep, errorCode: string) {
  AppAnalytics.track(FiatExchangeEvents.pay_send_failed, { step, errorCode })
}

function trackPayout(outcome: PayPayoutOutcome, createdAt: number | undefined, status?: string) {
  AppAnalytics.track(FiatExchangeEvents.pay_payout_result, {
    outcome,
    ...(status ? { status } : {}),
    ...(typeof createdAt === 'number' ? { durationMs: Math.max(0, Date.now() - createdAt) } : {}),
  })
}

function fail(error: PayError, patch: Parameters<typeof updatePayState>[0] = {}) {
  updatePayState({
    busy: false,
    error,
    unavailable: error.code === 'product_not_enabled',
    ...patch,
  })
}

// ---------------------------------------------------------------------------
// Recipient
// ---------------------------------------------------------------------------

export function* registerRecipientSaga(
  action: PayloadAction<{ breBKey: string; ownerName: string; idempotencyKey: string }>
) {
  const { idempotencyKey } = action.payload
  const breBKey = normalizeBreBKey(action.payload.breBKey)
  const ownerName = action.payload.ownerName.trim().replace(/\s+/g, ' ')
  if (!breBKey || !isValidOwnerName(ownerName)) {
    fail({ scope: 'recipient', code: 'invalid_input' })
    return
  }
  updatePayState({
    step: 'verifying',
    busy: true,
    error: null,
    unavailable: false,
    destination: null,
    effectiveRate: null,
    quote: null,
  })
  let destination: Destination
  try {
    destination = yield* withPaySession((token) =>
      createThirdPartyDestination(token, { breBKey, ownerName }, idempotencyKey)
    )
  } catch (err) {
    Logger.warn(TAG, 'createThirdPartyDestination failed', err)
    const error = toPayError(err, 'recipient', 'destination_create_failed')
    if (!isExpectedRefusal(error.code)) {
      report(err, 'pay_destination_create_failed', error.code)
    }
    fail(error, { step: 'recipient' })
    return
  }
  if (destination.ownership !== 'third_party') {
    fail({ scope: 'recipient', code: 'own_key' }, { step: 'recipient' })
    return
  }
  updatePayState({ destination })
  let attempts = 0
  while (destination.status === 'pending' && attempts < DESTINATION_POLL_MAX_ATTEMPTS) {
    yield* delay(DESTINATION_POLL_DELAY_MS)
    attempts++
    try {
      destination = yield* withPaySession((token) => getPayDestination(token, destination.id))
      updatePayState({ destination })
    } catch (err) {
      Logger.warn(TAG, 'getPayDestination failed, will retry', err)
    }
  }
  if (destination.status === 'verified') {
    updatePayState({ step: 'confirm_recipient', busy: false })
    return
  }
  const code =
    destination.status === 'rejected'
      ? (destination.rejection_reason ?? 'directory_no_match')
      : 'verification_timeout'
  fail({ scope: 'recipient', code }, { step: 'recipient' })
}

// Pesos or Dolares when only that one has a balance; null when both (or none) do.
export function* onlyFundingWithBalance() {
  const tokensById = yield* select(tokensByIdSelector, [NetworkId['celo-mainnet']])
  const usdc = !!tokensById[networkConfig.usdcTokenId]?.balance.gt(0)
  const copmToken = tokensById[networkConfig.copmTokenId]
  const copm = !!copmToken?.balance.gt(0) && !!copmToken.priceUsd?.gt(0)
  if (usdc === copm) return null
  return usdc ? ('usdc' as const) : ('copm' as const)
}

export function* confirmRecipientSaga(action: PayloadAction<{ idempotencyKey: string }>) {
  const { destination } = getPayState()
  if (!destination || destination.status !== 'verified') {
    Logger.warn(TAG, 'confirm ignored: no verified destination')
    return
  }
  updatePayState({ busy: true, error: null })
  try {
    // Back from a later step: the holder was already confirmed.
    const confirmed = destination.confirmed_at
      ? destination
      : yield* withPaySession((token) =>
          confirmPayDestination(token, destination.id, action.payload.idempotencyKey)
        )
    const only = yield* call(onlyFundingWithBalance)
    updatePayState({
      destination: confirmed,
      step: only ? 'amount' : 'funding',
      busy: false,
      ...(only ? { funding: only, fundingSkipped: true } : { fundingSkipped: false }),
    })
  } catch (err) {
    Logger.warn(TAG, 'confirmPayDestination failed', err)
    const error = toPayError(err, 'recipient', 'destination_confirm_failed')
    if (!isExpectedRefusal(error.code)) {
      report(err, 'pay_destination_confirm_failed', error.code)
    }
    fail(error)
    return
  }
  yield* call(fetchEstimateSaga)
}

// ---------------------------------------------------------------------------
// Estimate and quote
// ---------------------------------------------------------------------------

// GET /direct/rates is not proxied, so the estimate comes from a quote at a
// reference amount. The quote is never paid; it expires on its own.
function* fetchEstimateSaga() {
  const { destination } = getPayState()
  if (!destination) return
  try {
    const quote = yield* withPaySession((token) =>
      createPayQuote(
        token,
        { destinationId: destination.id, amountCop: ESTIMATE_REFERENCE_COP },
        `estimate-${destination.id}-${Date.now()}`
      )
    )
    updatePayState({ effectiveRate: effectiveRateFromQuote(quote) })
  } catch (err) {
    Logger.warn(TAG, 'estimate quote failed', err)
    if (isNotEnabled(err) || isLimitError(err)) {
      fail(toPayError(err, 'estimate', 'estimate_failed'))
      return
    }
    // The estimate is a hint; the review quote is what counts.
    updatePayState({ effectiveRate: null })
  }
}

export function* requestQuoteSaga(action: PayloadAction<{ usdc: string; idempotencyKey: string }>) {
  const { usdc, idempotencyKey } = action.payload
  const { destination } = getPayState()
  if (!destination) return
  // The tier range from remote config; the screen already narrowed it to the
  // person's level, and the server enforces both.
  if (!usdcInRange(usdc, usdcTierRange('pay'))) {
    fail({ scope: 'quote', code: 'out_of_range' })
    return
  }
  updatePayState({ busy: true, error: null, usdc })
  if (!getPayState().effectiveRate) {
    yield* call(fetchEstimateSaga)
    if (getPayState().unavailable || getPayState().error) return
  }
  const effectiveRate = getPayState().effectiveRate
  if (!effectiveRate) {
    fail({ scope: 'quote', code: 'rate_unavailable' })
    return
  }
  try {
    const quote = yield* withPaySession((token) =>
      createPayQuote(
        token,
        { destinationId: destination.id, amountCop: copForUsdc(usdc, effectiveRate) },
        idempotencyKey
      )
    )
    const refreshed = effectiveRateFromQuote(quote)
    if (getPayState().funding === 'copm') {
      const routeError = yield* call(copmRouteError, quoteUsdcToSend(quote), 'quote' as const)
      if (routeError) {
        trackSendFailed('swap', routeError.code)
        // A requote from the review lands here too: never leave the review without a quote.
        fail(routeError, {
          step: 'amount',
          quote: null,
          ...(refreshed ? { effectiveRate: refreshed } : {}),
        })
        return
      }
    }
    updatePayState({
      quote,
      step: 'review',
      busy: false,
      ...(refreshed ? { effectiveRate: refreshed } : {}),
    })
  } catch (err) {
    Logger.warn(TAG, 'pay quote failed', err)
    const error = toPayError(err, 'quote', 'quote_failed')
    if (!isExpectedRefusal(error.code)) {
      report(err, 'pay_quote_failed', error.code)
    }
    fail(error)
  }
}

// ---------------------------------------------------------------------------
// Payment and funding
// ---------------------------------------------------------------------------

class PayDepositGuardError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PayDepositGuardError'
  }
}

// The address must take USDC on Celo, and the amount must be what the user
// reviewed (within a small tolerance). Anything else would strand or overpay.
export function assertPayDeposit(
  payment: Payment,
  reviewedUsdc: string,
  reviewedQuoteId?: string
): string {
  if (reviewedQuoteId && payment.quote_id && payment.quote_id !== reviewedQuoteId) {
    throw new PayDepositGuardError('payment is for another quote')
  }
  const deposit = payment.deposit
  if (!deposit) throw new PayDepositGuardError('payment has no deposit')
  if (deposit.asset !== 'USDC') throw new PayDepositGuardError('deposit asset is not USDC')
  if (deposit.chain !== 'eip155:42220' && deposit.chain !== 'celo') {
    throw new PayDepositGuardError('deposit chain is not Celo')
  }
  if (deposit.token_contract.toLowerCase() !== USDC_ADDRESS_CELO.toLowerCase()) {
    throw new PayDepositGuardError('deposit token is not USDC on Celo')
  }
  if (deposit.amount?.asset !== 'USDC') {
    throw new PayDepositGuardError('deposit amount is not in USDC')
  }
  const amount = new BigNumber(deposit.amount.amount)
  if (!amount.isFinite() || amount.lte(0)) {
    throw new PayDepositGuardError('deposit amount is not positive')
  }
  const ceiling = new BigNumber(reviewedUsdc).times(DEPOSIT_AMOUNT_TOLERANCE.plus(1))
  if (amount.gt(ceiling)) throw new PayDepositGuardError('deposit amount above the reviewed one')
  return amount.shiftedBy(USDC_DECIMALS).integerValue(BigNumber.ROUND_CEIL).toFixed(0)
}

function* tryCancel(paymentId: string) {
  try {
    yield* withPaySession((token) => cancelPayment(token, paymentId, `cancel-${paymentId}`))
  } catch (err) {
    // Unfunded payments are canceled by the server after 30 minutes anyway.
    Logger.warn(TAG, `cancel ${paymentId} failed`, err)
    report(err, 'pay_cancel_failed', 'cancel')
  }
}

// Sends `amount` USDC base units to the deposit address. Returns the tx hash,
// or the reason no USDC left the wallet (a reverted transfer moves none). Reuses a transfer already broadcast
// for the same payment (sentTransactionLog keyed by flowId).
type TransferError = 'broadcast_failed' | 'insufficient_balance' | 'insufficient_gas' | 'reverted'
type TransferResult =
  | { error: TransferError; txHash?: undefined }
  | { error?: undefined; txHash: Hex }

function* transferUsdc(payment: Payment, amount: string) {
  const recipient = payment.deposit!.address
  const flowId = payFlowId(payment.id)
  const networkId = NetworkId['celo-mainnet']
  let txHash: Hex
  // Only a transfer broadcast in this run is timed; a resumed one has no start.
  let broadcastAt: number | null = null
  const alreadySent = yield* select(findRecordByIndexSelector, flowId, 0)
  if (alreadySent && alreadySent.status !== 'failed') {
    txHash = alreadySent.hash as Hex
  } else {
    const walletAddress = yield* select(walletAddressSelector)
    const tokensById = yield* select(tokensByIdSelector, [networkId])
    const usdcToken = tokensById[networkConfig.usdcTokenId]
    const feeCurrencies = yield* select(feeCurrenciesSelector, networkId)
    if (!walletAddress || !usdcToken?.address) {
      return { error: 'broadcast_failed' } as TransferResult
    }
    // Live: USDC bought with pesos a moment ago is not in the store yet.
    const live = yield* call(withLiveSpendBalances, {
      network: networkIdToNetwork[networkId],
      spendToken: usdcToken,
      feeCurrencies,
      address: walletAddress as Address,
    })
    if (live.spendToken.balance.shiftedBy(USDC_DECIMALS).lt(amount)) {
      return { error: 'insufficient_balance' } as TransferResult
    }
    const prepared = yield* call(prepareERC20TransferTransaction, {
      fromWalletAddress: walletAddress,
      toWalletAddress: recipient,
      sendToken: live.spendToken as TokenBalanceWithAddress,
      amount: BigInt(amount),
      feeCurrencies: live.feeCurrencies,
    })
    if (prepared.type !== 'possible') {
      return { error: 'insufficient_gas' } as TransferResult
    }
    const value = new BigNumber(amount).shiftedBy(-USDC_DECIMALS).toFixed()
    const context = newTransactionContext(TAG, `Pay ${flowId}`)
    const createStandbyTx = (
      transactionHash: string,
      feeCurrencyId?: string
    ): BaseStandbyTransaction => ({
      context,
      networkId,
      type: TokenTransactionTypeV2.Sent,
      amount: { value: `-${value}`, tokenId: networkConfig.usdcTokenId },
      address: recipient,
      metadata: {},
      transactionHash,
      feeCurrencyId,
    })
    const [hash] = yield* call(
      sendPreparedTransactions,
      getSerializablePreparedTransactions(prepared.transactions),
      networkId,
      [createStandbyTx],
      false,
      flowId
    )
    txHash = hash as Hex
    broadcastAt = Date.now()
  }
  updatePayState({ txHash })
  yield* put(payPendingTxHash({ paymentId: payment.id, txHash }))
  let receipt
  try {
    receipt = yield* call(
      [publicClient[networkIdToNetwork[networkId]], 'waitForTransactionReceipt'],
      { hash: txHash }
    )
  } catch (err) {
    if (broadcastAt !== null) trackTxPending({ flow: 'pay', broadcastAt })
    throw err
  }
  if (broadcastAt !== null) {
    trackTxConfirmed({
      flow: 'pay',
      broadcastAt,
      status: receipt.status === 'success' ? 'success' : 'reverted',
    })
  }
  yield* put(clearFlow({ flowId }))
  if (receipt.status !== 'success') {
    return { error: 'reverted' } as TransferResult
  }
  return { txHash } as TransferResult
}

type FundResult =
  | { error?: undefined; swapped?: boolean }
  | { error: CopmSwapErrorCode | FundFailure }
type FundFailure = 'swap_broadcast_failed' | 'swap_reverted' | 'swap_pending'

type MissingUsdcQuote =
  | { error: string; plan?: undefined; missing?: undefined }
  | { error?: undefined; plan?: undefined; missing?: undefined }
  | { error?: undefined; plan: CopmToUsdcPlan; missing: bigint }

// Quotes the COPm swap for the USDC the wallet lacks for `amount` (base units), with the
// same guarded quote the funding executes. Nothing is signed. No plan: the dollars cover it.
export function* quoteMissingUsdc(amount: string) {
  const networkId = NetworkId['celo-mainnet']
  const network = networkIdToNetwork[networkId]
  const walletAddress = yield* select(walletAddressSelector)
  const tokensById = yield* select(tokensByIdSelector, [networkId])
  const usdcToken = tokensById[networkConfig.usdcTokenId]
  const copmToken = tokensById[networkConfig.copmTokenId]
  const feeCurrencies = yield* select(feeCurrenciesSelector, networkId)
  if (!walletAddress || !usdcToken?.address || !copmToken?.address) {
    return { error: 'invalid_quote' } as MissingUsdcQuote
  }
  const liveUsdc = yield* call(withLiveSpendBalances, {
    network,
    spendToken: usdcToken,
    feeCurrencies,
    address: walletAddress as Address,
  })
  const held = BigInt(
    liveUsdc.spendToken.balance
      .shiftedBy(USDC_DECIMALS)
      .integerValue(BigNumber.ROUND_FLOOR)
      .toFixed(0)
  )
  const missing = BigInt(amount) - held
  if (missing <= BigInt(0)) return {} as MissingUsdcQuote

  const liveCopm = yield* call(withLiveSpendBalances, {
    network,
    spendToken: copmToken,
    feeCurrencies,
    address: walletAddress as Address,
  })
  try {
    const plan = yield* call(quoteCopmForExactUsdc, {
      walletAddress,
      usdcOut:
        missing +
        BigInt(new BigNumber(COPM_SWAP_FEE_BUFFER_USDC).shiftedBy(USDC_DECIMALS).toFixed(0)),
      copmToken: liveCopm.spendToken,
      usdcToken: liveUsdc.spendToken,
      feeCurrencies: liveCopm.feeCurrencies,
      referencePrices: yield* select(swapReferencePricesSelector),
      feature: 'bridgeramp' as const,
      acceptedLossBps: getPayState().copmAcceptedLoss?.totalBps,
    })
    updatePayState({ copmLossOffer: null, copmLossChanged: false })
    return { plan, missing } as MissingUsdcQuote
  } catch (err) {
    const refusedIn = copmInOfRefusal(err)
    const offer =
      refusedIn === null
        ? null
        : lossOffer(
            err,
            liveCopm.spendToken,
            liveUsdc.spendToken,
            new BigNumber(refusedIn.toString()).shiftedBy(-liveCopm.spendToken.decimals),
            COPM_TO_USDC_SLIPPAGE_PERCENTAGE
          )
    // Refused again after accepting: the person decides again on the new figure.
    const wasAccepted = !!getPayState().copmAcceptedLoss
    updatePayState({
      copmLossOffer: offer,
      copmLossChanged: !!offer && wasAccepted,
      ...(offer && wasAccepted ? { copmAcceptedLoss: null } : {}),
    })
    const guarded = isSwapQuoteGuardError(err)
    const refusal = rampPriceRefusal(err)
    const code =
      err instanceof CopmSwapError
        ? err.code
        : refusal
          ? PRICE_REFUSAL_CODES[refusal]
          : guarded && !isPriceRefusal(err)
            ? 'invalid_quote'
            : 'no_route'
    Logger.warn(TAG, `pay swap quote failed: ${code}`)
    // guardSwapQuote already reported its refusal.
    if (!guarded && code !== 'insufficient_copm' && code !== 'insufficient_gas') {
      report(err, 'pay_swap_quote_failed', code)
    }
    return { error: code } as MissingUsdcQuote
  }
}

// A price refusal says why, as in Cambiar, instead of "not available".
const PRICE_REFUSAL_CODES: Record<RampPriceRefusal, string> = {
  too_large: 'copm_too_large',
  loss_too_large: 'copm_loss_too_large',
  no_good_price: 'copm_no_good_price',
}
const PRICE_REFUSAL_ERRORS: readonly string[] = Object.values(PRICE_REFUSAL_CODES)

// Before a payment exists: can the pesos fund `usdc`? The dollars held are used first, so
// a quote is only needed when they alone fall short: no Dolares option to offer here.
export function* copmRouteError(usdc: string, scope: 'quote' | 'send') {
  const amount = new BigNumber(usdc)
    .shiftedBy(USDC_DECIMALS)
    .integerValue(BigNumber.ROUND_CEIL)
    .toFixed(0)
  const quoted = yield* call(quoteMissingUsdc, amount)
  updatePayState({ copmPriceCost: quoted.plan?.priceCost ?? null })
  if (!quoted.error) return null as PayError | null
  const code =
    quoted.error === 'insufficient_copm' ||
    quoted.error === 'insufficient_gas' ||
    PRICE_REFUSAL_ERRORS.includes(quoted.error)
      ? quoted.error
      : 'copm_unavailable'
  return { scope, code } as PayError | null
}

// Makes sure the wallet holds `amount` USDC (base units) for this payment by
// swapping only the missing part from COPm into the user's own wallet. A swap
// already sent for this payment (before an app kill) is only waited for, so a
// payment is never funded by two swaps.
export function* fundUsdcFromCopm(paymentId: string, amount: string) {
  const flowId = paySwapFlowId(paymentId)
  const networkId = NetworkId['celo-mainnet']
  const network = networkIdToNetwork[networkId]
  const walletAddress = yield* select(walletAddressSelector)
  const tokensById = yield* select(tokensByIdSelector, [networkId])
  const usdcToken = tokensById[networkConfig.usdcTokenId]
  const copmToken = tokensById[networkConfig.copmTokenId]
  const feeCurrencies = yield* select(feeCurrenciesSelector, networkId)
  if (!walletAddress || !usdcToken?.address || !copmToken?.address) {
    return { error: 'invalid_quote' } as FundResult
  }

  const records = yield* select(sentLogByFlowSelector, flowId)
  const lastSent = records?.length ? records[records.length - 1] : undefined
  let swapHash: Hex | null =
    lastSent && lastSent.status !== 'failed' ? (lastSent.hash as Hex) : null
  let swapped: bigint | null = null
  let receipt: TransactionReceipt | null = null

  if (swapHash) {
    // The log has no call types: a kill between the approve and the swap leaves
    // only the approve, which is sent to the COPm contract.
    const waited = yield* call(waitForSwapReceipt, network, swapHash)
    if (waited.error) return { error: waited.error } as FundResult
    if (waited.receipt.to?.toLowerCase() === copmToken.address.toLowerCase()) {
      yield* put(clearFlow({ flowId }))
      swapHash = null
    } else {
      receipt = waited.receipt
    }
  }

  if (!swapHash) {
    const quoted = yield* call(quoteMissingUsdc, amount)
    if (quoted.error) return { error: quoted.error } as FundResult
    if (!quoted.plan) return {} as FundResult
    const { plan, missing } = quoted

    const context = newTransactionContext(TAG, `Pay swap ${flowId}`)
    const copmIn = new BigNumber(plan.copmIn.toString()).shiftedBy(-copmToken.decimals).toFixed()
    const usdcOut = new BigNumber(plan.minUsdcOut.toString()).shiftedBy(-USDC_DECIMALS).toFixed()
    const createApprove = (transactionHash: string, feeCurrencyId?: string) => ({
      context,
      networkId,
      type: TokenTransactionTypeV2.Approval as const,
      transactionHash,
      tokenId: networkConfig.copmTokenId,
      approvedAmount: copmIn,
      feeCurrencyId,
    })
    const createSwap = (transactionHash: string, feeCurrencyId?: string) => ({
      context,
      networkId,
      type: TokenTransactionTypeV2.SwapTransaction as const,
      inAmount: { value: usdcOut, tokenId: networkConfig.usdcTokenId },
      outAmount: { value: copmIn, tokenId: networkConfig.copmTokenId },
      transactionHash,
      feeCurrencyId,
    })
    const creators: ((hash: string, feeCurrencyId?: string) => BaseStandbyTransaction)[] =
      plan.transactions.length === 2 ? [createApprove, createSwap] : [createSwap]
    try {
      let transactions = getSerializablePreparedTransactions(plan.transactions)
      if (plan.permit2) {
        transactions = yield* call(fillPermit2Swap, transactions, plan.permit2, {
          walletAddress,
          sellTokenAddress: copmToken.address,
          amountIn: plan.copmIn,
          minBuyAmount: plan.minUsdcOut,
        })
      }
      const hashes = yield* call(
        sendPreparedTransactions,
        transactions,
        networkId,
        creators,
        false,
        flowId
      )
      swapHash = hashes[hashes.length - 1] as Hex
      swapped = missing
    } catch (err) {
      const after = yield* select(sentLogByFlowSelector, flowId)
      const swapRecord =
        after && after.length === plan.transactions.length ? after[after.length - 1] : undefined
      // A 'failed' record left too: only its receipt wait failed.
      if (swapRecord) {
        // The swap left: it may still land, and this payment must wait for it.
        report(err, 'pay_swap_receipt_failed', 'swap_pending')
        return { error: 'swap_pending' } as FundResult
      }
      report(err, 'pay_swap_broadcast_failed', 'swap_broadcast_failed')
      yield* put(clearFlow({ flowId }))
      return { error: 'swap_broadcast_failed' } as FundResult
    }
  }

  if (!receipt) {
    const waited = yield* call(waitForSwapReceipt, network, swapHash!)
    if (waited.error) return { error: waited.error } as FundResult
    receipt = waited.receipt
  }
  if (receipt.status !== 'success') {
    yield* put(clearFlow({ flowId }))
    report(new Error('pay swap reverted'), 'pay_swap_reverted', 'swap_reverted')
    return { error: 'swap_reverted' } as FundResult
  }
  if (
    swapped !== null &&
    usdcReceivedInReceipt(receipt, usdcToken.address, walletAddress) < swapped
  ) {
    report(new Error('pay swap output short'), 'pay_swap_output_short', 'output_short')
    return { error: 'output_short' } as FundResult
  }
  if (swapped === null) {
    // Resumed: the swap's own output is unknown here, so the wallet must hold the deposit.
    const live = yield* call(withLiveSpendBalances, {
      network,
      spendToken: usdcToken,
      feeCurrencies,
      address: walletAddress as Address,
    })
    const held = BigInt(
      live.spendToken.balance
        .shiftedBy(USDC_DECIMALS)
        .integerValue(BigNumber.ROUND_FLOOR)
        .toFixed(0)
    )
    if (held < BigInt(amount)) {
      report(new Error('pay resumed swap output short'), 'pay_swap_output_short', 'output_short')
      return { error: 'output_short' } as FundResult
    }
  }
  return { swapped: true } as FundResult
}

type SwapWait =
  | { receipt: TransactionReceipt; error?: undefined }
  | { error: 'swap_pending'; receipt?: undefined }

function* waitForSwapReceipt(
  network: keyof typeof publicClient,
  hash: Hex
): Generator<any, SwapWait, any> {
  for (let attempt = 1; ; attempt++) {
    try {
      const receipt: TransactionReceipt = yield* call(
        [publicClient[network], 'waitForTransactionReceipt'],
        { hash, timeout: SWAP_RECEIPT_TIMEOUT_MS }
      )
      return { receipt }
    } catch (err) {
      if (attempt >= SWAP_RECEIPT_ATTEMPTS) {
        report(err, 'pay_swap_receipt_failed', 'swap_pending')
        return { error: 'swap_pending' }
      }
    }
  }
}

// Before a payment exists: can the wallet send this USDC and pay the network
// fee? Live balances, so a fee spent moments ago counts. A failed estimate does
// not block: transferUsdc checks again.
export function* transferPrecheck(usdcBaseUnits: string, funding: PayFunding = 'usdc') {
  const networkId = NetworkId['celo-mainnet']
  const walletAddress = yield* select(walletAddressSelector)
  const tokensById = yield* select(tokensByIdSelector, [networkId])
  const usdcToken = tokensById[networkConfig.usdcTokenId]
  const feeCurrencies = yield* select(feeCurrenciesSelector, networkId)
  if (!walletAddress || !usdcToken?.address) return null
  try {
    const live = yield* call(withLiveSpendBalances, {
      network: networkIdToNetwork[networkId],
      spendToken: usdcToken,
      feeCurrencies,
      address: walletAddress as Address,
    })
    const usdcHeld = live.spendToken.balance.shiftedBy(USDC_DECIMALS)
    if (usdcHeld.lt(usdcBaseUnits)) {
      if (funding !== 'copm') return 'insufficient_balance' as const
      // The swap sizes itself at send time; here only an obvious shortfall
      // stops before a payment is opened.
      const copm = tokensById[networkConfig.copmTokenId]
      const copmUsd = copm?.priceUsd ? copm.balance.times(copm.priceUsd) : null
      if (copmUsd && usdcHeld.plus(copmUsd.shiftedBy(USDC_DECIMALS)).lt(usdcBaseUnits)) {
        return 'insufficient_balance' as const
      }
      return null
    }
    const prepared = yield* call(prepareERC20TransferTransaction, {
      fromWalletAddress: walletAddress,
      toWalletAddress: walletAddress,
      sendToken: live.spendToken as TokenBalanceWithAddress,
      amount: BigInt(usdcBaseUnits),
      feeCurrencies: live.feeCurrencies,
    })
    return prepared.type === 'possible' ? null : ('insufficient_gas' as const)
  } catch (err) {
    Logger.warn(TAG, 'pay transfer pre-check failed', err)
    return null
  }
}

export function* sendSaga(action: PayloadAction<{ idempotencyKey: string }>) {
  const { idempotencyKey } = action.payload
  const { quote, step } = getPayState()
  if (step !== 'review' || !quote) {
    Logger.warn(TAG, `send ignored at step ${step}`)
    return
  }
  if (isQuoteExpired(quote)) {
    fail({ scope: 'payment', code: 'quote_expired' })
    return
  }
  const reviewedUsdc = quoteUsdcToSend(quote)
  const { funding } = getPayState()
  updatePayState({ step: 'sending', busy: true, error: null, txHash: null })
  AppAnalytics.track(FiatExchangeEvents.pay_send_start)

  const precheck = yield* call(
    transferPrecheck,
    new BigNumber(reviewedUsdc)
      .shiftedBy(USDC_DECIMALS)
      .integerValue(BigNumber.ROUND_CEIL)
      .toFixed(0),
    funding
  )
  if (precheck) {
    trackSendFailed('precheck', precheck)
    fail({ scope: 'send', code: precheck }, { step: 'amount', quote: null })
    return
  }
  if (funding === 'copm') {
    // The route can change between the review and this tap: no payment without one.
    const routeError = yield* call(copmRouteError, reviewedUsdc, 'send' as const)
    if (routeError) {
      trackSendFailed('swap', routeError.code)
      fail(routeError, { step: 'amount', quote: null })
      return
    }
  }

  const walletAddress = yield* select(walletAddressSelector)
  let payment: Payment
  let createdId: string | null = null
  try {
    const created = yield* withPaySession((token) =>
      createPayment(
        token,
        { quoteId: quote.id, returnAddress: (walletAddress as Address) ?? undefined },
        `${idempotencyKey}-payment`
      )
    )
    createdId = created.id
    // The deposit amount can move while awaiting funds: read it fresh.
    payment = yield* withPaySession((token) => getPayment(token, created.id))
    updatePayState({ payment })
  } catch (err) {
    Logger.warn(TAG, 'createPayment failed', err)
    if (createdId) {
      // Created but unreadable: nothing was sent, so close it instead of
      // leaving an open payment that blocks the next one.
      report(err, 'pay_payment_read_failed', 'payment_read_failed')
      yield* call(tryCancel, createdId)
      trackSendFailed('payment', 'payment_read_failed')
      fail({ scope: 'payment', code: 'payment_create_failed' }, { step: 'amount', quote: null })
      return
    }
    const error = toPayError(err, 'payment', 'payment_create_failed')
    if (
      error.code !== 'open_payment' &&
      error.code !== 'quote_expired' &&
      error.code !== CLIENT_LIMIT_EXCEEDED
    ) {
      report(err, 'pay_payment_create_failed', error.code)
    }
    trackSendFailed('payment', error.code)
    fail(error, { step: 'amount', quote: null })
    return
  }

  if (payment.status !== 'awaiting_funds') {
    trackSendFailed('payment', `status_${payment.status}`)
    fail({ scope: 'payment', code: `status_${payment.status}` }, { step: 'amount', quote: null })
    return
  }

  let amount: string
  try {
    amount = assertPayDeposit(payment, reviewedUsdc, quote.id)
  } catch (err) {
    report(err, 'pay_deposit_guard', 'invalid_deposit')
    yield* call(tryCancel, payment.id)
    trackSendFailed('deposit', 'invalid_deposit')
    fail({ scope: 'send', code: 'invalid_deposit' }, { step: 'amount', quote: null, payment: null })
    return
  }

  // From here USDC may leave the wallet: keep the payment across an app kill.
  const createdAt = Date.now()
  const fundingWallet = yield* select(walletAddressSelector)
  yield* put(
    payPendingSaved({
      paymentId: payment.id,
      createdAt,
      walletAddress: fundingWallet,
      usdc: reviewedUsdc,
      keyMasked: getPayState().destination?.key_masked,
    })
  )

  yield* call(fundAndTransfer, payment, amount, createdAt, funding === 'copm')
}

const SWAP_ERROR_COPY: Partial<Record<string, string>> = {
  insufficient_copm: 'insufficient_copm',
  insufficient_gas: 'insufficient_gas',
  no_route: 'swap_no_route',
  copm_too_large: 'copm_too_large',
  copm_loss_too_large: 'copm_loss_too_large',
  copm_no_good_price: 'copm_no_good_price',
}

// Funds (pesos: swap first) and sends the exact deposit, then tracks the
// payment. Shared by a fresh send and by a resume after an app kill, so every
// failure gets its own screen: a resumed flow lands on the key step, where an
// inline notice was never seen.
function* fundAndTransfer(payment: Payment, amount: string, createdAt: number, withCopm: boolean) {
  const backTo = {
    step: 'problem' as const,
    quote: null,
    payment: null,
    txHash: null,
    sendPhase: null,
  }
  let swapped = false
  if (withCopm) {
    updatePayState({ sendPhase: 'swap' })
    const funded = yield* call(fundUsdcFromCopm, payment.id, amount)
    swapped = !funded.error && !!funded.swapped
    if (funded.error === 'swap_pending') {
      // The swap left but its receipt did not come: keep the payment and its
      // pending record so the next visit waits for that swap and pays.
      trackSendFailed('swap', 'swap_pending')
      fail({ scope: 'tracking', code: 'swap_pending' }, { ...backTo, problem: 'swap_pending' })
      return
    }
    if (funded.error) {
      yield* call(tryCancel, payment.id)
      yield* put(payPendingCleared({ paymentId: payment.id }))
      yield* put(payRecordDropped({ paymentId: payment.id }))
      trackSendFailed('swap', funded.error)
      fail(
        { scope: 'send', code: SWAP_ERROR_COPY[funded.error] ?? 'swap_failed' },
        { ...backTo, problem: 'swap_failed' }
      )
      return
    }
  }

  updatePayState({ sendPhase: 'transfer' })
  try {
    const result = yield* call(transferUsdc, payment, amount)
    if (result.error) {
      yield* call(tryCancel, payment.id)
      yield* put(payPendingCleared({ paymentId: payment.id }))
      yield* put(payRecordDropped({ paymentId: payment.id }))
      if (result.error !== 'insufficient_balance' && result.error !== 'insufficient_gas') {
        report(new Error(`pay transfer ${result.error}`), 'pay_send_failed', result.error)
      }
      trackSendFailed(result.error === 'reverted' ? 'receipt' : 'transfer', result.error)
      fail(
        { scope: 'send', code: swapped ? 'swap_done_send_failed' : result.error },
        { ...backTo, problem: swapped ? 'in_dollars' : 'send_failed' }
      )
      yield* put(clearFlow({ flowId: paySwapFlowId(payment.id) }))
      return
    }
    AppAnalytics.track(FiatExchangeEvents.pay_send_success)
  } catch (err) {
    const sent = yield* select(findRecordByIndexSelector, payFlowId(payment.id), 0)
    // A 'failed' record left too: only its receipt wait failed.
    const broadcast = !!sent
    Logger.warn(TAG, `pay transfer failed (broadcast=${broadcast})`, err)
    report(err, broadcast ? 'pay_receipt_failed' : 'pay_broadcast_failed', 'transfer')
    if (!broadcast) {
      yield* call(tryCancel, payment.id)
      yield* put(payPendingCleared({ paymentId: payment.id }))
      yield* put(payRecordDropped({ paymentId: payment.id }))
      trackSendFailed('transfer', 'broadcast_failed')
      fail(
        { scope: 'send', code: swapped ? 'swap_done_send_failed' : 'broadcast_failed' },
        { ...backTo, problem: swapped ? 'in_dollars' : 'send_failed' }
      )
      yield* put(clearFlow({ flowId: paySwapFlowId(payment.id) }))
      return
    }
    // Sent but the receipt is unknown: the payment status tells the rest.
    trackSendFailed('receipt', 'receipt_unknown')
    updatePayState({ error: { scope: 'send', code: 'receipt_unknown' } })
  }

  yield* put(clearFlow({ flowId: paySwapFlowId(payment.id) }))
  updatePayState({ step: 'tracking', busy: false, sendPhase: null })
  yield* call(pollPaymentSaga, payPoll({ paymentId: payment.id, createdAt }))
}

function isPendingExpired(createdAt: number | undefined, nowMs = Date.now()): boolean {
  return typeof createdAt === 'number' && nowMs - createdAt > PENDING_PAYMENT_MAX_AGE_MS
}

// Stops tracking for good: the pending record goes and the screen shows the
// support path with the payment id as the code.
function* dropPending(paymentId: string, code: string, createdAt?: number) {
  report(new Error(`pay pending ${code}`), 'pay_pending_dropped', code)
  trackPayout('dropped', createdAt, code)
  yield* put(payPendingCleared({ paymentId }))
  // Its own screen with the support code; nothing is tracked or resumed again.
  updatePayState({
    step: 'problem',
    problem: 'lost',
    busy: false,
    payment: null,
    txHash: null,
    error: { scope: 'tracking', code, requestId: paymentId },
  })
}

// One poll loop per payment: the screen's mount, its refresh and a resume
// can each ask for one while another is still running.
let activePollId: string | null = null

export function* pollPaymentSaga(action: PayloadAction<{ paymentId: string; createdAt?: number }>) {
  const { paymentId, createdAt } = action.payload
  if (activePollId === paymentId) {
    Logger.debug(TAG, `poll already running for ${paymentId}`)
    return
  }
  activePollId = paymentId
  try {
    yield* call(pollPaymentLoop, paymentId, createdAt)
  } finally {
    if (activePollId === paymentId) activePollId = null
  }
}

// Only a payment made in this session knows the full key and the typed name; a payment
// resumed after a restart is not saved.
function* savePayee() {
  const { breBKey, ownerName, destination, quote } = getPayState()
  const key = normalizeBreBKey(breBKey)
  const name = ownerName.trim().replace(/\s+/g, ' ')
  const walletAddress = yield* select(walletAddressSelector)
  if (!key || !name || !walletAddress) return
  yield* put(
    payeeSaved({
      key,
      name,
      walletAddress,
      lastPaidAt: Date.now(),
      ...(destination?.key_masked ? { keyMasked: destination.key_masked } : {}),
      ...(quote ? { lastPaidUsdc: quoteUsdcToSend(quote) } : {}),
    })
  )
}

function* pollPaymentLoop(paymentId: string, createdAt: number | undefined) {
  if (getPayState().error?.scope === 'tracking') updatePayState({ error: null })
  let attempts = 0
  let maxAttempts = PAYMENT_POLL_MIN_ATTEMPTS
  while (attempts < maxAttempts) {
    if (isPendingExpired(createdAt)) {
      yield* call(dropPending, paymentId, 'pending_expired', createdAt)
      return
    }
    try {
      const payment = yield* withPaySession((token) => getPayment(token, paymentId))
      maxAttempts = paymentPollMaxAttempts(payment.settlement_time?.max_minutes)
      const outcome = paymentOutcome(payment)
      if (outcome === 'pending') {
        updatePayState({ payment })
      } else {
        if (outcome === 'failed') {
          report(new Error(`pay payment ${payment.status}`), 'pay_not_completed', payment.status)
        }
        trackPayout(outcome, createdAt, payment.status)
        if (outcome === 'completed') yield* call(savePayee)
        yield* put(payPendingCleared({ paymentId }))
        updatePayState({ payment, step: 'done', busy: false })
        return
      }
    } catch (err) {
      if (
        err instanceof TucopRampError &&
        (err.httpStatus === 404 || err.httpStatus === 403) &&
        !isSessionError(err)
      ) {
        Logger.warn(TAG, `getPayment ${err.httpStatus}, dropping the pending payment`)
        yield* call(dropPending, paymentId, 'payment_not_found', createdAt)
        return
      }
      Logger.warn(TAG, 'getPayment failed, will retry', err)
    }
    yield* delay(PAYMENT_POLL_DELAY_MS)
    attempts++
  }
  // The USDC was sent and the pesos are still owed: support has to look at
  // it. The pending record stays so the next visit keeps tracking it.
  report(
    new Error(`pay poll gave up after ${attempts} attempts`),
    'pay_poll_exhausted',
    'poll_timeout'
  )
  trackPayout('timeout', createdAt)
  updatePayState({
    busy: false,
    error: { scope: 'tracking', code: 'poll_timeout' },
  })
}

export function* resumePaymentSaga() {
  const pending = yield* select(bridgeRampPendingPaymentSelector)
  if (!pending || getPayState().step !== 'recipient') return
  if (isPendingExpired(pending.createdAt)) {
    yield* call(dropPending, pending.paymentId, 'pending_expired', pending.createdAt)
    return
  }
  const transfer = yield* select(findRecordByIndexSelector, payFlowId(pending.paymentId), 0)
  const swap = yield* select(sentLogByFlowSelector, paySwapFlowId(pending.paymentId))
  if (swap?.length && !transfer) {
    yield* call(resumeCopmFunding, pending.paymentId, pending.createdAt, pending.usdc)
    return
  }
  updatePayState({ step: 'tracking', busy: false, error: null, txHash: pending.txHash })
  yield* call(
    pollPaymentSaga,
    payPoll({ paymentId: pending.paymentId, createdAt: pending.createdAt })
  )
}

// The app was killed after the pesos swap went out and before the USDC
// transfer. The payment is read again and funded with that same swap.
function* resumeCopmFunding(paymentId: string, createdAt: number, reviewedUsdc?: string) {
  updatePayState({
    step: 'sending',
    busy: true,
    error: null,
    txHash: null,
    funding: 'copm',
    usdc: reviewedUsdc ?? null,
  })
  let payment: Payment
  try {
    payment = yield* withPaySession((token) => getPayment(token, paymentId))
  } catch (err) {
    Logger.warn(TAG, 'resume getPayment failed, tracking instead', err)
    updatePayState({ step: 'tracking', busy: false })
    yield* call(pollPaymentSaga, payPoll({ paymentId, createdAt }))
    return
  }
  updatePayState({ payment })
  if (payment.status !== 'awaiting_funds') {
    yield* put(clearFlow({ flowId: paySwapFlowId(paymentId) }))
    updatePayState({ step: 'tracking', busy: false })
    yield* call(pollPaymentSaga, payPoll({ paymentId, createdAt }))
    return
  }
  let amount: string
  try {
    const reviewed = reviewedUsdc ?? (payment.total_amount ?? payment.source_amount)?.amount
    if (!reviewed) throw new PayDepositGuardError('payment has no amount')
    amount = assertPayDeposit(payment, reviewed, payment.quote_id)
  } catch (err) {
    report(err, 'pay_deposit_guard', 'invalid_deposit')
    yield* call(tryCancel, paymentId)
    yield* put(payPendingCleared({ paymentId }))
    yield* put(payRecordDropped({ paymentId }))
    yield* put(clearFlow({ flowId: paySwapFlowId(paymentId) }))
    fail(
      { scope: 'send', code: 'invalid_deposit', requestId: paymentId },
      { step: 'problem', problem: 'lost', quote: null, payment: null }
    )
    return
  }
  yield* call(fundAndTransfer, payment, amount, createdAt, true)
}

export function* abandonSaga() {
  const { payment, step } = getPayState()
  // Never drop a payment whose USDC may be on its way.
  if (step === 'sending' || step === 'tracking') return
  if (payment && payment.status === 'awaiting_funds') {
    yield* call(tryCancel, payment.id)
  }
  resetPayState()
}

export function* bridgeRampPaySaga() {
  yield* takeLeading(
    payRegisterRecipient.type,
    withPin(registerRecipientSaga, {
      reason: (action: ReturnType<typeof payRegisterRecipient>) =>
        i18n.t('bridgeRampPay.pin.verify', { key: action.payload.breBKey.trim() }),
    })
  )
  yield* takeLeading(payConfirmRecipient.type, withPin(confirmRecipientSaga))
  yield* takeLeading(payRequestQuote.type, withPin(requestQuoteSaga))
  yield* takeLeading(
    paySend.type,
    withPin(sendSaga, {
      reason: () => {
        const { quote } = getPayState()
        return quote
          ? i18n.t('bridgeRampPay.pin.pay', { amount: usdLabel(quoteUsdcToSend(quote)) })
          : undefined
      },
    })
  )
  yield* takeLeading(payPoll.type, pollPaymentSaga)
  yield* takeLeading(payAbandon.type, abandonSaga)
  yield* takeLeading(payResume.type, resumePaymentSaga)
}
