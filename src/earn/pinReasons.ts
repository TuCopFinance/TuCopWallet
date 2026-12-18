import { PayloadAction } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import { neeruPositionsSelector } from 'src/earn/neeru/selectors'
import { depositCancel, withdrawCancel } from 'src/earn/slice'
import { closePositionCancel } from 'src/earn/neeru/slice'
import { DepositInfo, WithdrawInfo } from 'src/earn/types'
import i18n from 'src/i18n'
import { COPM_TOKEN_ID_MAINNET } from 'src/web3/networkConfig'
import { put, select } from 'typed-redux-saga'

// Earn amounts are COPm (Pesos) or a dollar token; nothing else is offered.
function amountLabel(tokenId: string | undefined, amount: string | undefined) {
  if (!amount || !new BigNumber(amount).isFinite()) return undefined
  return tokenId === COPM_TOKEN_ID_MAINNET ? copLabel(amount) : usdLabel(amount)
}

export function depositPinReason(action: PayloadAction<DepositInfo>) {
  const amount = amountLabel(action.payload.fromTokenId, action.payload.fromTokenAmount)
  return amount ? i18n.t('pinReason.invest', { amount }) : undefined
}

export function withdrawPinReason(action: PayloadAction<WithdrawInfo>) {
  const amount = amountLabel(action.payload.pool.dataProps.depositTokenId, action.payload.amount)
  return amount ? i18n.t('pinReason.withdraw', { amount }) : undefined
}

export function* closePositionPinReason(action: PayloadAction<{ positionId: string }>) {
  const positions = yield* select(neeruPositionsSelector)
  const position = positions.find((p) => p.positionId === action.payload.positionId)
  const total = position?.currentPayoutIfClosed?.total
  return total ? i18n.t('pinReason.withdraw', { amount: copLabel(total) }) : undefined
}

export function* emergencyClosePinReason(action: PayloadAction<{ positionId: string }>) {
  const positions = yield* select(neeruPositionsSelector)
  const position = positions.find((p) => p.positionId === action.payload.positionId)
  return position?.amount
    ? i18n.t('pinReason.withdraw', { amount: copLabel(position.amount) })
    : undefined
}

export function* undoDepositStart() {
  yield* put(depositCancel())
}

export function* undoWithdrawStart() {
  yield* put(withdrawCancel())
}

export function* undoClosePositionStart() {
  yield* put(closePositionCancel())
}
