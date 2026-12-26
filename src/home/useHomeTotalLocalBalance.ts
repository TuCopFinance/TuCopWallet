import BigNumber from 'bignumber.js'
import { useMoneyBuckets } from 'src/home/useMoneyBuckets'

export { SUPPORTED_INVESTMENT_APP_IDS } from 'src/home/useMoneyBuckets'

/**
 * Sum of the Inicio balance cards (Pesos, Dolares, Oro, Inversiones) in local currency,
 * built from the same pieces BalanceCard shows. Null until token balances are loaded.
 */
export function useHomeTotalLocalBalance(): BigNumber | null {
  const { loaded, totalLocal } = useMoneyBuckets()
  return loaded ? totalLocal : null
}
