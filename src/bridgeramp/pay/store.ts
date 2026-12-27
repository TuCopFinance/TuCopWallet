import type { LossOffer, SwapPriceCost } from 'src/swap/quoteGuards'
import { useSyncExternalStore } from 'react'
import { Destination } from 'src/bridgeramp/api'
import { Payment, PayQuote } from 'src/bridgeramp/pay/api'
import { ClientLimitError } from 'src/tucopramp/clientLimitErrors'

// The pay flow keeps its state outside the persisted Redux tree on purpose: a
// new persisted slice needs a schema migration, and nothing here has to
// survive a restart except the USDC transfer, which sentTransactionLog (keyed
// by the flowId) already dedupes. A payment left open after a restart either
// gets funded on a retry of the same flow or is canceled unfunded by the
// server after 30 minutes.

export type PayStep =
  // Enter the Bre-B key.
  | 'recipient'
  // Enter the recipient's name, then verify the key.
  | 'name'
  // Bre-B directory lookup in progress.
  | 'verifying'
  // Show holder name, bank, last four of the document; the payer confirms.
  | 'confirm_recipient'
  // Pick Pesos or Dolares to pay with.
  | 'funding'
  // Type the dollars; the COP estimate shows under it.
  | 'amount'
  // Quote, fee, recipient, 2-minute countdown.
  | 'review'
  // Payment created, USDC transfer being signed / mined.
  | 'sending'
  // USDC sent, waiting for the COP to arrive (15-30 minutes).
  | 'tracking'
  // Terminal: completed / refunded / canceled / failed.
  | 'done'
  // Money may have moved and the payment did not go through: one screen per
  // outcome (see PayProblem), shown wherever the flow was, also after a resume.
  | 'problem'

export type PayProblem =
  // The pesos swap failed; nothing left the wallet.
  | 'swap_failed'
  // The pesos were swapped but the dollars were not sent: they stay in the wallet.
  | 'in_dollars'
  // The pesos swap went out and its receipt did not come yet.
  | 'swap_pending'
  // The dollars were not sent.
  | 'send_failed'
  // A payment kept across an app kill could not be confirmed.
  | 'lost'

// While sending with pesos: the swap first, then the transfer.
export type PaySendPhase = 'swap' | 'transfer'

// What the user pays with. USDC is always what reaches the payment; with
// pesos the missing USDC is bought with COPm into the user's own wallet first.
export type PayFunding = 'usdc' | 'copm'

export type PayErrorScope = 'recipient' | 'estimate' | 'quote' | 'payment' | 'send' | 'tracking'

export interface PayError {
  scope: PayErrorScope
  code: string
  requestId?: string
  // pay_limit_exceeded: which limit (per_operation, integrator_day,
  // integrator_month) and its value; amount_below_minimum: the minimum.
  check?: string
  limit?: string
  // The asset of `limit` when the API sent one: USDC, or COP for a floor in pesos.
  limitAsset?: string
  // client_limit_exceeded: the person's own level limit that was hit.
  clientLimit?: ClientLimitError | null
}

interface PayState {
  step: PayStep
  busy: boolean
  // The service is not enabled for us (product_not_enabled).
  unavailable: boolean
  destination: Destination | null
  // COP the recipient gets per USDC sent, fees included, from a reference
  // quote. Only for the estimate under the amount field.
  effectiveRate: string | null
  // As typed; kept so retry and "change key/name" do not make the user type them again.
  breBKey: string
  ownerName: string
  // Whole dollars the user asked to send; kept to requote on expiry.
  usdc: string | null
  funding: PayFunding
  quote: PayQuote | null
  payment: Payment | null
  txHash: string | null
  error: PayError | null
  problem: PayProblem | null
  sendPhase: PaySendPhase | null
  // Only one of Pesos and Dolares had a balance, so the pick was skipped.
  fundingSkipped: boolean
  // What the Pesos swap for this quote costs, when the quote could tell it.
  copmPriceCost: SwapPriceCost | null
  // Over 5% the Pesos swap may go on if the person accepts this loss (up to 15%).
  copmLossOffer: LossOffer | null
  // The loss the person accepted for this amount. In memory only: a resume asks again.
  copmAcceptedLoss: LossOffer | null
  // Refused again after accepting: the price moved.
  copmLossChanged: boolean
}

export const initialPayState: PayState = {
  step: 'recipient',
  busy: false,
  unavailable: false,
  destination: null,
  effectiveRate: null,
  breBKey: '',
  ownerName: '',
  usdc: null,
  funding: 'usdc',
  quote: null,
  payment: null,
  txHash: null,
  error: null,
  problem: null,
  sendPhase: null,
  fundingSkipped: false,
  copmPriceCost: null,
  copmLossOffer: null,
  copmAcceptedLoss: null,
  copmLossChanged: false,
}

let state: PayState = initialPayState
const listeners = new Set<() => void>()

export function getPayState(): PayState {
  return state
}

export function updatePayState(patch: Partial<PayState>): void {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export function resetPayState(): void {
  state = initialPayState
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePayState(): PayState {
  return useSyncExternalStore(subscribe, getPayState, getPayState)
}
