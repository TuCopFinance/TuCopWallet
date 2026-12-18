import { createContext, useContext } from 'react'
import { DirectWithdrawPrefill } from 'src/fiatExchanges/withdrawDraft'

// The Retirar v5 steps hand their choices to the TuCOP Ramp withdrawal through this context,
// so the amount and the key are already filled in when it opens.
export const DirectWithdrawPrefillContext = createContext<DirectWithdrawPrefill | null>(null)

export function useDirectWithdrawPrefill() {
  return useContext(DirectWithdrawPrefillContext)
}
