import { BridgeRampWithdrawStatus } from 'src/bridgeramp/slice'
import { PayStep } from 'src/bridgeramp/pay/store'
import { OfframpFlowStatus, OnrampFlowStatus } from 'src/tucopramp/slice'

export type RampAction = 'buy' | 'sell' | 'pay'

export interface RampStep {
  step: number
  total: number
}

const BRIDGE_SELL: Record<BridgeRampWithdrawStatus, number> = {
  idle: 1,
  creating: 1,
  start_failed: 1,
  review: 2,
  awaiting_payout: 3,
  completed: 4,
  failed: 4,
}

const P2P_SELL: Record<OfframpFlowStatus, number> = {
  idle: 1,
  quoting: 1,
  'quote-ready': 2,
  'creating-order': 2,
  'awaiting-deposit': 3,
  'deposit-confirmed': 4,
  processing: 4,
  'poll-timeout': 4,
  'refund-owed': 4,
  completed: 5,
  cancelling: 5,
  cancelled: 5,
  expired: 5,
  refunded: 5,
  error: 5,
}

const P2P_BUY: Record<OnrampFlowStatus, number> = {
  idle: 1,
  quoting: 1,
  'quote-ready': 2,
  'creating-order': 2,
  'awaiting-proof-upload': 3,
  'uploading-proof': 3,
  'awaiting-review': 4,
  verifying: 4,
  'poll-timeout': 4,
  'refund-owed': 4,
  completed: 5,
  rejected: 5,
  refunded: 5,
  cancelling: 5,
  cancelled: 5,
  expired: 5,
  error: 5,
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
}
const PAY_TOTAL = 6

const totalOf = (steps: Record<string, number>) => Math.max(...Object.values(steps))

const at = <S extends string>(steps: Record<S, number>, status: S): RampStep => ({
  step: steps[status],
  total: totalOf(steps),
})

export const bridgeSellStep = (status: BridgeRampWithdrawStatus) => at(BRIDGE_SELL, status)

// Retirar is amount, destination, service, then the service's own screen as its last step.
// A service opened from there keeps counting on that step; its results show no step.
export const RETIRAR_TOTAL = 4
export const retirarServiceStep = (inProgress: boolean): RampStep | null =>
  inProgress ? null : { step: RETIRAR_TOTAL, total: RETIRAR_TOTAL }
export const bridgeSellInProgress = (status: BridgeRampWithdrawStatus) =>
  status === 'awaiting_payout' || status === 'completed' || status === 'failed'
export const p2pSellStep = (status: OfframpFlowStatus) => at(P2P_SELL, status)
export const p2pBuyStep = (status: OnrampFlowStatus) => at(P2P_BUY, status)
export const payStep = (step: PayStep): RampStep | null => {
  const n = PAY[step]
  return n === null ? null : { step: n, total: PAY_TOTAL }
}
