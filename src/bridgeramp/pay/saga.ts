import { createAction, PayloadAction } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { Address, Hex } from 'viem'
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
import { clearFlow, findRecordByIndexSelector } from 'src/viem/sentTransactionLog'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { withPin } from 'src/tucopramp/pinSaga'
import { call, delay, put, select, takeLeading } from 'typed-redux-saga'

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

export function* confirmRecipientSaga(action: PayloadAction<{ idempotencyKey: string }>) {
  const { destination } = getPayState()
  if (!destination || destination.status !== 'verified') {
    Logger.warn(TAG, 'confirm ignored: no verified destination')
    return
  }
  updatePayState({ busy: true, error: null })
  try {
    const confirmed = yield* withPaySession((token) =>
      confirmPayDestination(token, destination.id, action.payload.idempotencyKey)
    )
    updatePayState({ destination: confirmed, step: 'amount', busy: false })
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
    if (usdcToken.balance.shiftedBy(USDC_DECIMALS).lt(amount)) {
      return { error: 'insufficient_balance' } as TransferResult
    }
    const prepared = yield* call(prepareERC20TransferTransaction, {
      fromWalletAddress: walletAddress,
      toWalletAddress: recipient,
      sendToken: usdcToken as TokenBalanceWithAddress,
      amount: BigInt(amount),
      feeCurrencies,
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

// Before a payment exists: can the wallet send this USDC and pay the network
// fee? Live balances, so a fee spent moments ago counts. A failed estimate does
// not block: transferUsdc checks again.
export function* transferPrecheck(usdcBaseUnits: string) {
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
    if (live.spendToken.balance.shiftedBy(USDC_DECIMALS).lt(usdcBaseUnits)) {
      return 'insufficient_balance' as const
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
  updatePayState({ step: 'sending', busy: true, error: null, txHash: null })
  AppAnalytics.track(FiatExchangeEvents.pay_send_start)

  const precheck = yield* call(
    transferPrecheck,
    new BigNumber(reviewedUsdc)
      .shiftedBy(USDC_DECIMALS)
      .integerValue(BigNumber.ROUND_CEIL)
      .toFixed(0)
  )
  if (precheck) {
    trackSendFailed('precheck', precheck)
    fail({ scope: 'send', code: precheck }, { step: 'amount', quote: null })
    return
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
  yield* put(payPendingSaved({ paymentId: payment.id, createdAt, walletAddress: fundingWallet }))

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
        { scope: 'send', code: result.error },
        { step: 'amount', quote: null, payment: null, txHash: null }
      )
      return
    }
    AppAnalytics.track(FiatExchangeEvents.pay_send_success)
  } catch (err) {
    const sent = yield* select(findRecordByIndexSelector, payFlowId(payment.id), 0)
    const broadcast = !!sent && sent.status !== 'failed'
    Logger.warn(TAG, `pay transfer failed (broadcast=${broadcast})`, err)
    report(err, broadcast ? 'pay_receipt_failed' : 'pay_broadcast_failed', 'transfer')
    if (!broadcast) {
      yield* call(tryCancel, payment.id)
      yield* put(payPendingCleared({ paymentId: payment.id }))
      yield* put(payRecordDropped({ paymentId: payment.id }))
      trackSendFailed('transfer', 'broadcast_failed')
      fail(
        { scope: 'send', code: 'broadcast_failed' },
        { step: 'amount', quote: null, payment: null }
      )
      return
    }
    // Sent but the receipt is unknown: the payment status tells the rest.
    trackSendFailed('receipt', 'receipt_unknown')
    updatePayState({ error: { scope: 'send', code: 'receipt_unknown' } })
  }

  updatePayState({ step: 'tracking', busy: false })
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
  // Back to the first step, where the notice with the support code shows and
  // nothing is tracked or resumed again.
  updatePayState({
    step: 'recipient',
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
  updatePayState({ step: 'tracking', busy: false, error: null, txHash: pending.txHash })
  yield* call(
    pollPaymentSaga,
    payPoll({ paymentId: pending.paymentId, createdAt: pending.createdAt })
  )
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
