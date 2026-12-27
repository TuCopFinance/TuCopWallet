import { RootState } from 'src/redux/reducers'

export const bridgeRampSessionSelector = (state: RootState) => state.bridgeramp.session

export const bridgeRampPartySelector = (state: RootState) => state.bridgeramp.party

export const bridgeRampDestinationsSelector = (state: RootState) => state.bridgeramp.destinations

export const bridgeRampWithdrawSelector = (state: RootState) => state.bridgeramp.withdraw

export const bridgeRampSwapSelector = (state: RootState) => state.bridgeramp.swap

export const bridgeRampDepositSelector = (state: RootState) => state.bridgeramp.deposit

export const bridgeRampSavedPayeesSelector = (state: RootState) => state.bridgeramp.savedPayees

export const bridgeRampPendingPaymentSelector = (state: RootState) =>
  state.bridgeramp.pendingPayment

export const bridgeRampRecordedPaymentsSelector = (state: RootState) => state.bridgeramp.payments

// Traces a finished or open operation leaves on the phone.
export const hasUsedBridgeRampSelector = (state: RootState) => {
  const { deposit, withdraw, payments, pendingPayment } = state.bridgeramp
  return (
    !!deposit.account ||
    !!withdraw.withdrawal ||
    withdraw.status !== 'idle' ||
    !!pendingPayment ||
    (payments ?? []).length > 0
  )
}
