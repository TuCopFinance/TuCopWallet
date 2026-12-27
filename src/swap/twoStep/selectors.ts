import { createSelector } from '@reduxjs/toolkit'
import BigNumber from 'bignumber.js'
import { RootState } from 'src/redux/reducers'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { getSupportedNetworkIdsForSwap } from 'src/tokens/utils'

const recordsSelector = (state: RootState) => state.twoStepSwap.byId

// The Dolares waiting for step 2, in whole units: never more than step 1
// delivered or than the wallet holds now.
export const twoStepWaitingSelector = createSelector(
  [
    recordsSelector,
    (state: RootState) => tokensByIdSelector(state, getSupportedNetworkIdsForSwap()),
  ],
  (records, tokensById) =>
    Object.values(records)
      .filter((r) => r.status === 'awaiting_step2' && !!r.receivedAmount)
      .map((r) => {
        const token = tokensById[r.intermediateTokenId]
        const decimals = token?.decimals ?? 6
        let amount = new BigNumber(r.receivedAmount ?? 0).shiftedBy(-decimals)
        if (token?.balance) amount = BigNumber.min(amount, token.balance)
        return { id: r.id, amount }
      })
      .filter((row) => row.amount.gt(0))
)
