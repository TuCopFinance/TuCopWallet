import { BridgeRampWithdrawStatus } from 'src/bridgeramp/slice'
import { PayStep } from 'src/bridgeramp/pay/store'
import { OfframpFlowStatus, OnrampFlowStatus } from 'src/tucopramp/slice'

export type RampAction = 'buy' | 'sell' | 'withdraw' | 'pay'

export interface RampStep {
  step: number
  total: number
}

// Rampa Externa buy: what to receive, the key, the wait. Without the receive choice
// (only Pesos offered) the key screen counts 1 of 2.
export const BRIDGE_BUY_STEPS = 3

const BRIDGE_SELL: Record<BridgeRampWithdrawStatus, number> = {
  idle: 1,
  creating: 1,
  start_failed: 1,
  review: 2,
  awaiting_payout: 3,
  completed: 4,
  failed: 4,
}

// Failure and cancel endings show no step: "Paso 5 de 5" reads as the happy end.
// Amount 1, payout and personal data 2, review 3, deposit 4, payout by an operator 5.
const P2P_SELL: Record<OfframpFlowStatus, number | null> = {
  idle: 1,
  quoting: 3,
  'quote-ready': 3,
  'creating-order': 3,
  'awaiting-deposit': 4,
  'deposit-confirmed': 5,
  processing: 5,
  'poll-timeout': 5,
  'refund-owed': 5,
  completed: 5,
  cancelling: null,
  cancelled: null,
  expired: null,
  refunded: null,
  error: null,
}

// Amount 1, personal data 2, review 3, pay and upload 4, review by an operator 5.
const P2P_BUY: Record<OnrampFlowStatus, number | null> = {
  idle: 1,
  quoting: 3,
  'quote-ready': 3,
  'creating-order': 3,
  'awaiting-proof-upload': 4,
  'uploading-proof': 4,
  'awaiting-review': 5,
  verifying: 5,
  'poll-timeout': 5,
  'refund-owed': 5,
  completed: 5,
  rejected: null,
  refunded: null,
  cancelling: null,
  cancelled: null,
  expired: null,
  error: null,
}

// Waiting and result states show no step.
const PAY: Record<PayStep, number | null> = {
  recipient: 1,
  name: 2,
  verifying: null,
  confirm_recipient: 3,
  funding: 4,
  amount: 5,
  review: 6,
  sending: null,
  tracking: null,
  done: null,
  problem: null,
}
const PAY_TOTAL = 6

const totalOf = (steps: Record<string, number | null>) =>
  Math.max(...Object.values(steps).filter((n): n is number => n !== null))

const at = <S extends string>(steps: Record<S, number>, status: S): RampStep => ({
  step: steps[status],
  total: totalOf(steps),
})

const atOrNone = <S extends string>(
  steps: Record<S, number | null>,
  status: S
): RampStep | null => {
  const step = steps[status]
  return step === null ? null : { step, total: totalOf(steps) }
}

export const bridgeSellStep = (status: BridgeRampWithdrawStatus) => at(BRIDGE_SELL, status)

// Retirar is amount, destination, service, then the service's own screen as its last step.
// A service opened from there keeps counting on that step; its results show no step.
export const RETIRAR_TOTAL = 4
export const retirarServiceStep = (inProgress: boolean): RampStep | null =>
  inProgress ? null : { step: RETIRAR_TOTAL, total: RETIRAR_TOTAL }
export const bridgeSellInProgress = (status: BridgeRampWithdrawStatus) =>
  status === 'awaiting_payout' || status === 'completed' || status === 'failed'
export const p2pSellStep = (status: OfframpFlowStatus, onAmountStep = true): RampStep | null => {
  const step = atOrNone(P2P_SELL, status)
  if (step && status === 'idle' && !onAmountStep) return { ...step, step: 2 }
  return step
}
// The form is one question per screen: only the amount is step 1, the personal data is step 2.
export const p2pBuyStep = (status: OnrampFlowStatus, onAmountStep = true): RampStep | null => {
  const step = atOrNone(P2P_BUY, status)
  if (step && status === 'idle' && !onAmountStep) return { ...step, step: 2 }
  return step
}
// Without the Pesos/Dolares pick (only one has a balance) the flow is one step shorter.
export const payStep = (step: PayStep, fundingSkipped = false): RampStep | null => {
  const n = PAY[step]
  if (n === null || (fundingSkipped && step === 'funding')) return null
  if (!fundingSkipped) return { step: n, total: PAY_TOTAL }
  return { step: n > PAY.funding! ? n - 1 : n, total: PAY_TOTAL - 1 }
}
