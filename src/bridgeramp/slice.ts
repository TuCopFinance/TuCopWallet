import { createSlice, PayloadAction } from '@reduxjs/toolkit'
import { REHYDRATE, RehydrateAction } from 'redux-persist'
import {
  DepositAccount,
  Destination,
  Party,
  WithdrawQuote,
  Withdrawal,
  WithdrawalPayout,
} from 'src/bridgeramp/api'
import { MentoDirection } from 'src/bridgeramp/mentoRouter'
import { getRehydratePayload } from 'src/redux/persist-helper'

// One Mento swap at a time. For the off-ramp the swap IS the ramp step on
// our side (COPm -> USDC delivered to the user's Bridge liquidation address);
// for the on-ramp it converts the USDC Bridge delivered into COPm.
export type BridgeRampSwapStatus = 'idle' | 'submitting' | 'broadcast' | 'confirmed' | 'failed'

export type BridgeRampSwapErrorCode =
  // The swap transaction was mined but reverted (slippage past amountOutMin,
  // oracle expired between quote and inclusion, deadline passed). Nothing
  // left the user's wallet except gas.
  | 'reverted'
  // Signing or broadcasting failed before the swap was mined. Covers RPC
  // errors, user cancelling the PIN prompt, nonce issues.
  | 'broadcast_failed'
  // The quote was older than the TTL when the saga ran; the screen must
  // re-quote.
  | 'stale_quote'
  // swapCalls refused the recipient (not an address, the Router, or the
  // user's own wallet for a withdraw).
  | 'invalid_recipient'
  // The swap was broadcast but its receipt could not be read (RPC error,
  // timeout). It may still land: the sent-tx record is kept, so a retry with
  // the same flowId waits for that same transaction and never signs again.
  | 'receipt_unknown'
  // The Mento COPm oracle has no valid median (market closed). Nothing was
  // signed; a deposit conversion stays pending and runs once it reopens.
  | 'market_closed'
  // A deposit conversion cannot pay the network fee, not even after
  // converting less USDC to leave room for it. Nothing was signed.
  | 'insufficient_gas'
  // The pesos withdraw: the wallet holds less USDC than the amount to send on.
  | 'insufficient_usdc'

export interface BridgeRampSwapState {
  status: BridgeRampSwapStatus
  flowId: string | null
  direction: MentoDirection | null
  // Base units as decimal strings so the slice stays serialisable.
  amountIn: string | null
  quotedAmountOut: string | null
  // Where the Router delivers the output token: the liquidation address for
  // a withdraw, the user's own wallet for a deposit conversion.
  recipient: string | null
  approveTxHash: string | null
  swapTxHash: string | null
  errorCode: BridgeRampSwapErrorCode | null
}

type LoadStatus = 'idle' | 'loading' | 'loaded' | 'error'

// Party session for TuCOPRamp's platform API. Memory only: the token is shown
// once by the server and lasts an hour, so a cold start simply opens a new one.
export interface BridgeRampSession {
  token: string
  expiresAt: number // unix seconds
  partyId: string | null
}

export interface BridgeRampPartyState {
  status: LoadStatus
  value: Party | null
  // True when TuCOPRamp answered party_required: the wallet has proved the
  // address but no party is linked to this app yet (onboarding needed).
  needsOnboarding: boolean
  errorCode: string | null
  // POST /parties in flight / refused. Success lands in `value`.
  onboarding: {
    status: 'idle' | 'submitting' | 'error'
    errorCode: string | null
    // TuCOPRamp's request id, for support (party_identity_not_proven...).
    errorRequestId: string | null
  }
}

export interface BridgeRampDestinationsState {
  status: LoadStatus
  items: Destination[]
  errorCode: string | null
  // The key being registered right now, until the directory answers.
  registering: { destinationId: string | null; status: 'idle' | 'pending' | 'error' }
}

// Off-ramp through Bridge, end to end. The chain-side swap is tracked in
// `swap`; this is the TuCOPRamp side (quote, operation, payout).
export type BridgeRampWithdrawStatus =
  | 'idle'
  // POST /withdrawals (the reusable address) + POST /quotes in flight.
  | 'creating'
  // Opening the operation failed before anything was signed (no wallet,
  // quote refused, below the floor...). The amount step shows why.
  | 'start_failed'
  // Address known, waiting for the user to confirm the swap on review.
  | 'review'
  // Swap confirmed on-chain; polling the address until Bridge's payout for
  // this swap reaches a final state.
  | 'awaiting_payout'
  | 'completed'
  | 'failed'

export type BridgeRampWithdrawErrorCode =
  | 'no_wallet'
  | 'session_failed'
  | 'quote_failed'
  | 'create_failed'
  | 'payout_failed'
  | 'poll_timeout'
  | string

export interface BridgeRampWithdrawState {
  status: BridgeRampWithdrawStatus
  // COPm the user is sending, base units as a decimal string. Set when the
  // operation is opened; the review step re-quotes Mento for exactly this.
  copmAmountIn: string | null
  // What the user withdraws: 'dollars' when copmAmountIn holds USDC base units (the
  // dollars panel). Null before a withdrawal is opened, and on state saved before this field.
  currency: 'pesos' | 'dollars' | null
  // Price from TuCOPRamp (Bridge rate, fee); only used to estimate the COP.
  quote: WithdrawQuote | null
  // The party's reusable withdrawal address for the chosen key.
  withdrawal: Withdrawal | null
  // COP the user should receive for the swap's guaranteed USDC, whole pesos.
  estimatedCop: string | null
  // One per review attempt, so the swap's sendPreparedTransactions flowId is
  // unique per withdrawal even though the address is reused. Stable across
  // retries of the same attempt.
  attemptId: string | null
  // The swap that funded this withdrawal, kept here so progress still shows
  // it after a restart (the swap slice resets on cold start).
  swapTxHash: string | null
  // Pesos withdraw: the swap lands in the user's wallet and this exact USDC
  // (base units) is then sent to the address, from that wallet. Set when the
  // swap is signed; the transfer hash once it is broadcast.
  transferUsdc: string | null
  transferTxHash: string | null
  // Payouts already on the address before this swap, so the one this swap
  // causes can be told apart.
  knownPayoutIds: string[]
  // Bridge's payout for this swap, once it shows up.
  payout: WithdrawalPayout | null
  errorCode: BridgeRampWithdrawErrorCode | null
  // Server error code / request id for support, when TuCOPRamp said why.
  errorRequestId: string | null
  // amount_below_minimum: the minimum per withdrawal in dollars, as the API
  // answered it.
  errorMinimumUsd: string | null
}

// On-ramp through Bridge. The user pays COP by Bre-B to the virtual account
// in `account`; Bridge sends USDC to the wallet; the app converts it to COPm.
// There is no per-deposit operation on TuCOPRamp's side, so arrival is
// detected from the wallet's own USDC balance against `usdcBaseline`.
export type BridgeRampDepositStatus = 'idle' | 'creating' | 'ready' | 'failed'

// What the user chose to receive (Recargar > TuCOP Ramp): pesos are converted from the
// dollars that arrive, dollars stay as they are.
export type DepositReceive = 'pesos' | 'dollars'

// The last deposit that finished, kept until the user has seen it so the result
// survives an app restart.
export interface BridgeRampDepositDone {
  kind: DepositReceive
  usdcAmount: string // USDC base units that arrived (pesos: the part converted)
  copmAmount: string | null // COPm base units quoted for the conversion
  txHash: string | null // the conversion swap
  arrivedAt: number | null // when the dollars were seen in the wallet (ms)
  at: number // when it finished (ms)
}

export interface BridgeRampDepositState {
  status: BridgeRampDepositStatus
  account: DepositAccount | null
  errorCode: string | null
  errorRequestId: string | null
  // On-chain USDC balance, base units, the arrival check compares against.
  // An increase is treated as Bridge's payout only within
  // DEPOSIT_WINDOW_MS of `instructionsShownAt`.
  usdcBaseline: string | null
  // When the deposit instructions were last on screen (ms). Outside the
  // window after it, USDC that shows up is not a ramp payout: the baseline
  // simply moves to the current balance.
  instructionsShownAt: number | null
  // When the last conversion settled (ms). Until an on-chain read at or
  // below the new baseline is seen (or the guard times out), increases are
  // ignored: a node that has not caught up with the swap still reports the
  // USDC it spent.
  settledAt: number | null
  // USDC detected and handed to the conversion, until the swap confirms.
  // `convertAmount` is set when the wallet pays gas in USDC and only part of
  // the deposit can be converted.
  pending: {
    usdcAmount: string
    flowId: string
    convertAmount?: string
    detectedAt?: number
  } | null
  // A conversion (quote, pricing, signing or waiting) is running right now.
  // Memory only; the screen hides retry / keep while it is set.
  converting: boolean
  receive: DepositReceive
  done: BridgeRampDepositDone | null
}

// A third-party payment whose USDC may already be on its way. Persisted so a
// funded payment is not lost when the app is killed: the pay screen resumes
// tracking it on the next visit and the ramp chooser points to it.
export interface BridgeRampPendingPayment {
  paymentId: string
  txHash: string | null
  createdAt: number // ms
  // The USDC the user reviewed, so a resumed send guards the deposit against it.
  usdc?: string
}

// Every payment to a key this app funded, newest first. TuCOPRamp has no
// list of payments (only GET /payments/{id}), so "Mis ordenes" reads each of
// these. Tagged with the wallet that funded it; the whole slice goes with the
// account on delete / restore like pendingPayment.
export interface BridgeRampRecordedPayment {
  paymentId: string
  walletAddress: string // lower case
  createdAt: number // ms
  // The paid key as the ramp masks it, for the row's "Pagando a" line.
  keyMasked?: string
}

export const MAX_RECORDED_PAYMENTS = 50

// A Bre-B key this wallet already paid, so the pay flow can offer it again.
export interface BridgeRampSavedPayee {
  key: string
  name: string
  walletAddress: string // lower case
  lastPaidAt: number // ms
  // What lists show; the full key is only used to verify it again.
  keyMasked?: string
  lastPaidUsdc?: string
}

export const MAX_SAVED_PAYEES = 20

interface State {
  pendingPayment: BridgeRampPendingPayment | null
  payments: BridgeRampRecordedPayment[]
  savedPayees: BridgeRampSavedPayee[]
  session: BridgeRampSession | null
  party: BridgeRampPartyState
  destinations: BridgeRampDestinationsState
  withdraw: BridgeRampWithdrawState
  deposit: BridgeRampDepositState
  swap: BridgeRampSwapState
}

const initialSwapState: BridgeRampSwapState = {
  status: 'idle',
  flowId: null,
  direction: null,
  amountIn: null,
  quotedAmountOut: null,
  recipient: null,
  approveTxHash: null,
  swapTxHash: null,
  errorCode: null,
}

const initialOnboarding = { status: 'idle' as const, errorCode: null, errorRequestId: null }

const initialPartyState: BridgeRampPartyState = {
  status: 'idle',
  value: null,
  needsOnboarding: false,
  errorCode: null,
  onboarding: initialOnboarding,
}

const initialDestinationsState: BridgeRampDestinationsState = {
  status: 'idle',
  items: [],
  errorCode: null,
  registering: { destinationId: null, status: 'idle' },
}

const initialWithdrawState: BridgeRampWithdrawState = {
  status: 'idle',
  copmAmountIn: null,
  currency: null,
  quote: null,
  withdrawal: null,
  estimatedCop: null,
  attemptId: null,
  swapTxHash: null,
  transferUsdc: null,
  transferTxHash: null,
  knownPayoutIds: [],
  payout: null,
  errorCode: null,
  errorRequestId: null,
  errorMinimumUsd: null,
}

const initialDepositState: BridgeRampDepositState = {
  status: 'idle',
  account: null,
  errorCode: null,
  errorRequestId: null,
  usdcBaseline: null,
  instructionsShownAt: null,
  settledAt: null,
  pending: null,
  converting: false,
  receive: 'pesos',
  done: null,
}

export const initialState: State = {
  pendingPayment: null,
  payments: [],
  savedPayees: [],
  session: null,
  party: initialPartyState,
  destinations: initialDestinationsState,
  withdraw: initialWithdrawState,
  deposit: initialDepositState,
  swap: initialSwapState,
}

// completed is the COP delivered; the other final states mean the USDC came
// back or the payout stopped. payment_processed and the rest are older names.
const PAYOUT_COMPLETED = new Set(['completed', 'payment_processed'])
const PAYOUT_FAILED = new Set([
  'failed',
  'refunded',
  'canceled',
  'undeliverable',
  'returned',
  'error',
])
export function payoutOutcome(payout: WithdrawalPayout): 'completed' | 'failed' | 'processing' {
  if (PAYOUT_COMPLETED.has(payout.status)) return 'completed'
  if (PAYOUT_FAILED.has(payout.status)) return 'failed'
  return 'processing'
}

const slice = createSlice({
  name: 'bridgeramp',
  initialState,
  reducers: {
    payPendingSaved: (
      state,
      action: PayloadAction<{
        paymentId: string
        createdAt: number
        walletAddress?: string | null
        usdc?: string
        keyMasked?: string
      }>
    ) => {
      const { paymentId, createdAt, walletAddress, usdc, keyMasked } = action.payload
      state.pendingPayment = { paymentId, createdAt, txHash: null, ...(usdc ? { usdc } : {}) }
      if (walletAddress) {
        state.payments = [
          {
            paymentId,
            createdAt,
            walletAddress: walletAddress.toLowerCase(),
            ...(keyMasked ? { keyMasked } : {}),
          },
          ...state.payments.filter((payment) => payment.paymentId !== paymentId),
        ].slice(0, MAX_RECORDED_PAYMENTS)
      }
    },
    // The transfer failed before broadcast: no money moved, so the payment is
    // not an order to list.
    payRecordDropped: (state, action: PayloadAction<{ paymentId: string }>) => {
      state.payments = state.payments.filter(
        (payment) => payment.paymentId !== action.payload.paymentId
      )
    },
    payPendingTxHash: (state, action: PayloadAction<{ paymentId: string; txHash: string }>) => {
      if (state.pendingPayment?.paymentId === action.payload.paymentId) {
        state.pendingPayment.txHash = action.payload.txHash
      }
    },
    payeeSaved: (state, action: PayloadAction<BridgeRampSavedPayee>) => {
      const payee = { ...action.payload, walletAddress: action.payload.walletAddress.toLowerCase() }
      state.savedPayees = [
        payee,
        ...state.savedPayees.filter(
          (saved) => !(saved.key === payee.key && saved.walletAddress === payee.walletAddress)
        ),
      ].slice(0, MAX_SAVED_PAYEES)
    },
    payPendingCleared: (state, action: PayloadAction<{ paymentId: string }>) => {
      if (state.pendingPayment?.paymentId === action.payload.paymentId) {
        state.pendingPayment = null
      }
    },
    sessionOpened: (state, action: PayloadAction<BridgeRampSession>) => {
      state.session = action.payload
    },
    sessionCleared: (state) => {
      state.session = null
    },
    partyLoading: (state) => {
      state.party.status = 'loading'
      state.party.errorCode = null
    },
    partyLoaded: (state, action: PayloadAction<Party>) => {
      state.party = {
        status: 'loaded',
        value: action.payload,
        needsOnboarding: false,
        errorCode: null,
        onboarding: initialOnboarding,
      }
    },
    partyNeedsOnboarding: (state) => {
      state.party = {
        ...state.party,
        status: 'loaded',
        value: null,
        needsOnboarding: true,
        errorCode: null,
      }
    },
    onboardingSubmitting: (state) => {
      state.party.onboarding = { status: 'submitting', errorCode: null, errorRequestId: null }
    },
    onboardingFailed: (state, action: PayloadAction<{ code: string; requestId?: string }>) => {
      state.party.onboarding = {
        status: 'error',
        errorCode: action.payload.code,
        errorRequestId: action.payload.requestId ?? null,
      }
    },
    partyFailed: (state, action: PayloadAction<{ code: string }>) => {
      state.party.status = 'error'
      state.party.errorCode = action.payload.code
    },
    destinationsLoading: (state) => {
      state.destinations.status = 'loading'
      state.destinations.errorCode = null
    },
    destinationsLoaded: (state, action: PayloadAction<Destination[]>) => {
      state.destinations.status = 'loaded'
      state.destinations.items = action.payload
      state.destinations.errorCode = null
    },
    destinationsFailed: (state, action: PayloadAction<{ code: string }>) => {
      state.destinations.status = 'error'
      state.destinations.errorCode = action.payload.code
    },
    destinationRegistering: (state) => {
      state.destinations.registering = { destinationId: null, status: 'pending' }
    },
    // Upserts the destination (pending, verified or rejected) into the list.
    destinationUpdated: (state, action: PayloadAction<Destination>) => {
      const incoming = action.payload
      const index = state.destinations.items.findIndex((d) => d.id === incoming.id)
      if (index === -1) {
        state.destinations.items.unshift(incoming)
      } else {
        state.destinations.items[index] = incoming
      }
      if (state.destinations.registering.status === 'pending') {
        state.destinations.registering.destinationId = incoming.id
        if (incoming.status !== 'pending') {
          state.destinations.registering.status = 'idle'
        }
      }
    },
    destinationRegisterFailed: (state, action: PayloadAction<{ code: string }>) => {
      state.destinations.registering.status = 'error'
      state.destinations.errorCode = action.payload.code
    },
    withdrawCreating: (
      state,
      action: PayloadAction<{ copmAmountIn: string; currency?: 'pesos' | 'dollars' }>
    ) => {
      state.withdraw = {
        ...initialWithdrawState,
        status: 'creating',
        copmAmountIn: action.payload.copmAmountIn,
        currency: action.payload.currency ?? 'pesos',
      }
    },
    withdrawReady: (
      state,
      action: PayloadAction<{
        quote: WithdrawQuote
        withdrawal: Withdrawal
        estimatedCop: string
        knownPayoutIds: string[]
        attemptId: string
      }>
    ) => {
      state.withdraw.status = 'review'
      state.withdraw.attemptId = action.payload.attemptId
      state.withdraw.swapTxHash = null
      state.withdraw.transferUsdc = null
      state.withdraw.transferTxHash = null
      state.withdraw.quote = action.payload.quote
      state.withdraw.withdrawal = action.payload.withdrawal
      state.withdraw.estimatedCop = action.payload.estimatedCop
      state.withdraw.knownPayoutIds = action.payload.knownPayoutIds
      state.withdraw.payout = null
    },
    // Retirar v5 "Actualizar valor": a fresh price for the same withdrawal while on review.
    withdrawQuoteRefreshed: (
      state,
      action: PayloadAction<{ quote: WithdrawQuote; estimatedCop: string }>
    ) => {
      if (state.withdraw.status !== 'review') return
      state.withdraw.quote = action.payload.quote
      state.withdraw.estimatedCop = action.payload.estimatedCop
      state.withdraw.errorCode = null
      state.withdraw.errorRequestId = null
    },
    // The refresh could not reach the server: the review stays, with a retry.
    withdrawQuoteRefreshFailed: (
      state,
      action: PayloadAction<{ code: string; requestId?: string }>
    ) => {
      if (state.withdraw.status !== 'review') return
      state.withdraw.errorCode = action.payload.code
      state.withdraw.errorRequestId = action.payload.requestId ?? null
    },
    // The pesos swap is about to be signed: remember what goes on to the address.
    withdrawTransferPlanned: (state, action: PayloadAction<{ usdc: string }>) => {
      if (state.withdraw.status !== 'review') return
      state.withdraw.transferUsdc = action.payload.usdc
      state.withdraw.transferTxHash = null
    },
    withdrawAwaitingPayout: (state) => {
      state.withdraw.status = 'awaiting_payout'
    },
    withdrawPayoutUpdated: (state, action: PayloadAction<WithdrawalPayout>) => {
      const payout = action.payload
      state.withdraw.payout = payout
      if (payoutOutcome(payout) === 'completed') {
        state.withdraw.status = 'completed'
      } else if (payoutOutcome(payout) === 'failed') {
        state.withdraw.status = 'failed'
        state.withdraw.errorCode = `payout_${payout.status}`
      }
    },
    // Opening the withdrawal failed; nothing was signed. Payout failures go
    // through withdrawPayoutUpdated instead.
    withdrawFailed: (
      state,
      action: PayloadAction<{
        code: BridgeRampWithdrawErrorCode
        requestId?: string
        minimumUsd?: string
      }>
    ) => {
      state.withdraw.status = 'start_failed'
      state.withdraw.errorCode = action.payload.code
      state.withdraw.errorRequestId = action.payload.requestId ?? null
      state.withdraw.errorMinimumUsd = action.payload.minimumUsd ?? null
    },
    // Polling gave up but the payout may still land; the status stays as is
    // and the screen offers a manual refresh.
    withdrawPollTimedOut: (state) => {
      state.withdraw.errorCode = 'poll_timeout'
    },
    withdrawReset: (state) => {
      state.withdraw = initialWithdrawState
      state.swap = initialSwapState
    },
    depositCreating: (state) => {
      state.deposit.status = 'creating'
      state.deposit.errorCode = null
      state.deposit.errorRequestId = null
    },
    depositReady: (
      state,
      action: PayloadAction<{ account: DepositAccount; usdcBaseline: string | null; at: number }>
    ) => {
      state.deposit.status = 'ready'
      state.deposit.account = action.payload.account
      state.deposit.errorCode = null
      state.deposit.errorRequestId = null
      // The baseline is set once and kept until a deposit settles: a payout
      // that landed while the app was closed must still read as an increase
      // when the user comes back to this screen.
      // Null when the USDC balance is not known yet; checkDepositSaga sets it
      // once it is.
      if (state.deposit.usdcBaseline === null && action.payload.usdcBaseline !== null) {
        state.deposit.usdcBaseline = action.payload.usdcBaseline
        state.deposit.instructionsShownAt = action.payload.at
      }
    },
    // Lowers the baseline when USDC left the wallet, so a later deposit is
    // never under-counted.
    depositBaselineUpdated: (state, action: PayloadAction<{ usdcBaseline: string }>) => {
      state.deposit.usdcBaseline = action.payload.usdcBaseline
    },
    // A fresh start for arrival detection: the current balance is the
    // baseline and the window starts now (first check, or the last time the
    // instructions were shown is too long ago).
    depositRebaselined: (state, action: PayloadAction<{ usdcBaseline: string; at: number }>) => {
      state.deposit.usdcBaseline = action.payload.usdcBaseline
      state.deposit.instructionsShownAt = action.payload.at
      state.deposit.settledAt = null
    },
    // The instructions are on screen: keep the deposit window open.
    depositInstructionsSeen: (state, action: PayloadAction<{ at: number }>) => {
      state.deposit.instructionsShownAt = action.payload.at
    },
    // An on-chain read caught up with the last conversion.
    depositSettleGuardCleared: (state) => {
      state.deposit.settledAt = null
    },
    depositConverting: (state, action: PayloadAction<{ converting: boolean }>) => {
      state.deposit.converting = action.payload.converting
    },
    // The wallet pays gas in USDC: only this much of the pending deposit is
    // converted, the rest pays the fee.
    depositConvertAmountAdjusted: (
      state,
      action: PayloadAction<{ flowId: string; usdcAmount: string }>
    ) => {
      if (state.deposit.pending?.flowId === action.payload.flowId) {
        state.deposit.pending.convertAmount = action.payload.usdcAmount
      }
    },
    depositFailed: (state, action: PayloadAction<{ code: string; requestId?: string }>) => {
      state.deposit.status = 'failed'
      state.deposit.errorCode = action.payload.code
      state.deposit.errorRequestId = action.payload.requestId ?? null
    },
    // USDC above the baseline showed up in the wallet: hand it to the swap.
    depositDetected: (
      state,
      action: PayloadAction<{ usdcAmount: string; flowId: string; detectedAt?: number }>
    ) => {
      state.deposit.pending = action.payload
    },
    depositReceiveChosen: (state, action: PayloadAction<{ receive: DepositReceive }>) => {
      state.deposit.receive = action.payload.receive
      state.deposit.done = null
    },
    // The user asked for dollars and they arrived: nothing to convert. The baseline
    // moves to the new balance so they are not counted again.
    depositArrivedInDollars: (
      state,
      action: PayloadAction<{ usdcAmount: string; usdcBaseline: string; at: number }>
    ) => {
      const { usdcAmount, usdcBaseline, at } = action.payload
      state.deposit.usdcBaseline = usdcBaseline
      state.deposit.settledAt = null
      state.deposit.instructionsShownAt = at
      state.deposit.done = {
        kind: 'dollars',
        usdcAmount,
        copmAmount: null,
        txHash: null,
        arrivedAt: at,
        at,
      }
    },
    depositDoneDismissed: (state) => {
      state.deposit.done = null
    },
    // The swap confirmed (or the user gave up on it): the new USDC balance is
    // the baseline for the next deposit.
    depositSettled: (
      state,
      action: PayloadAction<{
        usdcBaseline: string
        at: number
        done?: Omit<BridgeRampDepositDone, 'kind' | 'at'>
      }>
    ) => {
      if (action.payload.done) {
        state.deposit.done = { kind: 'pesos', ...action.payload.done, at: action.payload.at }
      }
      state.deposit.pending = null
      state.deposit.usdcBaseline = action.payload.usdcBaseline
      state.deposit.settledAt = action.payload.at
      // The screen was open for the whole conversion (it can wait hours for
      // the market): the deposit window restarts from here.
      state.deposit.instructionsShownAt = action.payload.at
    },
    // The user left the deposit in USDC: nothing to convert, and the baseline
    // moves past it.
    depositKept: (state, action: PayloadAction<{ usdcBaseline: string }>) => {
      if (state.swap.flowId !== null && state.swap.flowId === state.deposit.pending?.flowId) {
        state.swap = initialSwapState
      }
      state.deposit.pending = null
      state.deposit.usdcBaseline = action.payload.usdcBaseline
      state.deposit.settledAt = null
    },
    depositReset: (state) => {
      state.deposit = { ...initialDepositState, account: state.deposit.account }
      state.swap = initialSwapState
    },
    swapSubmitting: (
      state,
      action: PayloadAction<{
        flowId: string
        direction: MentoDirection
        amountIn: string
        quotedAmountOut: string
        recipient: string
      }>
    ) => {
      state.swap = {
        ...initialSwapState,
        ...action.payload,
        status: 'submitting',
      }
    },
    swapBroadcast: (
      state,
      // resumed: the hash was broadcast in an earlier run, this one only waits for it.
      action: PayloadAction<{ approveTxHash: string | null; swapTxHash: string; resumed?: boolean }>
    ) => {
      state.swap.status = 'broadcast'
      state.swap.approveTxHash = action.payload.approveTxHash
      state.swap.swapTxHash = action.payload.swapTxHash
      // The off-ramp swap under review funds the withdrawal: keep its hash
      // with the withdrawal so it survives a restart.
      if (state.swap.direction === 'copmToUsdc' && state.withdraw.status === 'review') {
        const deposit = state.withdraw.withdrawal?.deposit.address
        const isTransfer =
          !!state.withdraw.transferUsdc &&
          !!deposit &&
          state.swap.recipient?.toLowerCase() === deposit.toLowerCase()
        if (isTransfer) {
          state.withdraw.transferTxHash = action.payload.swapTxHash
        } else {
          state.withdraw.swapTxHash = action.payload.swapTxHash
        }
      }
    },
    swapConfirmed: (state, _action: PayloadAction<{ confirmedAt: number }>) => {
      state.swap.status = 'confirmed'
    },
    // `flowId` tags failures that happen before swapSubmitting (deposit
    // conversion quoting/pricing) with the flow they belong to.
    swapFailed: (
      state,
      action: PayloadAction<{ code: BridgeRampSwapErrorCode; flowId?: string }>
    ) => {
      state.swap.status = 'failed'
      state.swap.errorCode = action.payload.code
      if (action.payload.flowId) {
        state.swap.flowId = action.payload.flowId
      }
      // A mined revert of the swap funding the withdrawal under review: the
      // COPm never left, so the next Confirm signs a new swap. A reverted
      // transfer of the pesos withdraw keeps the swap: its USDC is in the
      // wallet and only the transfer is sent again.
      if (
        action.payload.code === 'reverted' &&
        state.swap.direction === 'copmToUsdc' &&
        state.withdraw.status === 'review'
      ) {
        const deposit = state.withdraw.withdrawal?.deposit.address
        const isTransfer =
          !!state.withdraw.transferUsdc &&
          !!deposit &&
          state.swap.recipient?.toLowerCase() === deposit.toLowerCase()
        if (isTransfer) {
          state.withdraw.transferTxHash = null
        } else {
          state.withdraw.swapTxHash = null
          state.withdraw.transferUsdc = null
        }
      }
    },
  },
  extraReducers: (builder) => {
    builder.addCase(REHYDRATE, (state, action: RehydrateAction) => {
      const rehydrated = getRehydratePayload(action, 'bridgeramp') as Partial<State> | undefined
      // In-flight swap state resets on cold start: sendPreparedTransactions
      // keeps its own per-flowId record of what was broadcast, and the flow
      // screen re-quotes anyway.
      //
      // The withdraw operation survives only while it is funded and the
      // payout is still owed (awaiting_payout), so the screen can keep
      // polling after a restart, or while its swap was broadcast but not
      // confirmed (review with swapTxHash), so the screen can check that
      // transaction again. Final results (completed/failed) and anything
      // earlier are dropped: reopening the screen days later must start a
      // new withdrawal, not show an old outcome.
      const persistedWithdraw = rehydrated?.withdraw
      // Pre-2026-10-08 state (one withdrawal per operation) has no
      // knownPayoutIds and cannot be followed any more; drop it.
      const keepWithdraw =
        Array.isArray(persistedWithdraw?.knownPayoutIds) &&
        !!persistedWithdraw?.withdrawal &&
        (persistedWithdraw?.status === 'awaiting_payout' ||
          (persistedWithdraw?.status === 'review' && !!persistedWithdraw?.swapTxHash))
      // The deposit account is permanent and the baseline/pending pair is what
      // lets a payout that arrived while the app was closed be converted on
      // the next visit, so all three survive. Transient status does not.
      const persistedDeposit = rehydrated?.deposit
      // An account stored before 2026-10-08 lacks deposit_instructions: drop
      // it so the screen fetches it again, but keep the baseline and pending.
      const persistedAccount = persistedDeposit?.account?.deposit_instructions
        ? persistedDeposit.account
        : null
      const deposit: BridgeRampDepositState = persistedDeposit?.account
        ? {
            ...initialDepositState,
            status: persistedAccount ? 'ready' : initialDepositState.status,
            account: persistedAccount,
            usdcBaseline: persistedDeposit.usdcBaseline ?? null,
            instructionsShownAt: persistedDeposit.instructionsShownAt ?? null,
            settledAt: persistedDeposit.settledAt ?? null,
            pending: persistedDeposit.pending ?? null,
            receive: persistedDeposit.receive === 'dollars' ? 'dollars' : 'pesos',
            done: validDone(persistedDeposit.done),
          }
        : state.deposit
      const persistedPending = rehydrated?.pendingPayment
      const pendingPayment =
        persistedPending && typeof persistedPending.paymentId === 'string'
          ? {
              paymentId: persistedPending.paymentId,
              txHash: persistedPending.txHash ?? null,
              createdAt: persistedPending.createdAt ?? Date.now(),
            }
          : null
      const payments = Array.isArray(rehydrated?.payments)
        ? rehydrated.payments
            .filter(
              (payment) =>
                !!payment &&
                typeof payment.paymentId === 'string' &&
                typeof payment.walletAddress === 'string' &&
                typeof payment.createdAt === 'number'
            )
            .map(({ paymentId, walletAddress, createdAt }) => ({
              paymentId,
              walletAddress: walletAddress.toLowerCase(),
              createdAt,
            }))
            .slice(0, MAX_RECORDED_PAYMENTS)
        : []
      const savedPayees = Array.isArray(rehydrated?.savedPayees)
        ? rehydrated.savedPayees
            .filter(
              (payee) =>
                !!payee &&
                typeof payee.key === 'string' &&
                typeof payee.name === 'string' &&
                typeof payee.walletAddress === 'string' &&
                typeof payee.lastPaidAt === 'number'
            )
            .map(({ key, name, walletAddress, lastPaidAt, keyMasked, lastPaidUsdc }) => ({
              key,
              name,
              walletAddress: walletAddress.toLowerCase(),
              lastPaidAt,
              ...(typeof keyMasked === 'string' ? { keyMasked } : {}),
              ...(typeof lastPaidUsdc === 'string' ? { lastPaidUsdc } : {}),
            }))
            .slice(0, MAX_SAVED_PAYEES)
        : []
      return {
        ...state,
        pendingPayment,
        payments,
        savedPayees,
        withdraw: keepWithdraw ? { ...initialWithdrawState, ...persistedWithdraw } : state.withdraw,
        deposit,
      }
    })
  },
})

export const {
  payPendingSaved,
  payRecordDropped,
  payPendingTxHash,
  payPendingCleared,
  payeeSaved,
  sessionOpened,
  sessionCleared,
  partyLoading,
  partyLoaded,
  partyNeedsOnboarding,
  partyFailed,
  onboardingSubmitting,
  onboardingFailed,
  destinationsLoading,
  destinationsLoaded,
  destinationsFailed,
  destinationRegistering,
  destinationUpdated,
  destinationRegisterFailed,
  withdrawCreating,
  withdrawReady,
  withdrawQuoteRefreshed,
  withdrawQuoteRefreshFailed,
  withdrawTransferPlanned,
  withdrawAwaitingPayout,
  withdrawPayoutUpdated,
  withdrawFailed,
  withdrawPollTimedOut,
  depositCreating,
  depositReady,
  depositBaselineUpdated,
  depositRebaselined,
  depositInstructionsSeen,
  depositSettleGuardCleared,
  depositConverting,
  depositConvertAmountAdjusted,
  depositFailed,
  depositDetected,
  depositReceiveChosen,
  depositArrivedInDollars,
  depositDoneDismissed,
  depositSettled,
  depositKept,
  depositReset,
  withdrawReset,
  swapSubmitting,
  swapBroadcast,
  swapConfirmed,
  swapFailed,
} = slice.actions

export default slice.reducer

function validDone(done: any): BridgeRampDepositDone | null {
  if (
    !done ||
    (done.kind !== 'pesos' && done.kind !== 'dollars') ||
    typeof done.usdcAmount !== 'string' ||
    typeof done.at !== 'number'
  ) {
    return null
  }
  return {
    kind: done.kind,
    usdcAmount: done.usdcAmount,
    copmAmount: typeof done.copmAmount === 'string' ? done.copmAmount : null,
    txHash: typeof done.txHash === 'string' ? done.txHash : null,
    arrivedAt: typeof done.arrivedAt === 'number' ? done.arrivedAt : null,
    at: done.at,
  }
}
