import BigNumber from 'bignumber.js'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { getPositionBalanceLocal } from 'src/positions/getPositionBalanceUsd'
import { positionsByBalanceUsdSelector } from 'src/positions/selectors'
import { useSelector } from 'src/redux/hooks'
import { useCOPm, useDollarUsdBalance, useTotalTokenBalance } from 'src/tokens/hooks'

// Investments on Inicio only count positions of apps integrated in the wallet.
export const SUPPORTED_INVESTMENT_APP_IDS = new Set(['allbridge', 'neeru-vaults'])

/**
 * Sum of the Inicio balance cards (Pesos, Dolares, Oro, Inversiones) in local currency,
 * built from the same pieces BalanceCard shows. Null until token balances are loaded.
 */
export function useHomeTotalLocalBalance(): BigNumber | null {
  const totalTokenBalance = useTotalTokenBalance()
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const positions = useSelector(positionsByBalanceUsdSelector)
  const goldPriceUsd = useSelector(
    (state: { gold: { goldPriceUsd: number | null } }) => state.gold.goldPriceUsd
  )
  const { balance: goldBalance } = useXaut0Balance()
  const copmToken = useCOPm()
  const dollarsUsd = useDollarUsdBalance()

  if (totalTokenBalance === null) {
    return null
  }

  const pesos = copmToken ? copmToken.balance : new BigNumber(0)
  const dollarsLocal = usdToLocalRate ? dollarsUsd.multipliedBy(usdToLocalRate) : new BigNumber(0)
  const goldLocal =
    goldPriceUsd && usdToLocalRate && !goldBalance.isZero()
      ? new BigNumber(goldPriceUsd).multipliedBy(usdToLocalRate).multipliedBy(goldBalance)
      : new BigNumber(0)
  const positionsLocal = positions
    .filter((p) => SUPPORTED_INVESTMENT_APP_IDS.has(p.appId))
    .reduce((sum, p) => sum.plus(getPositionBalanceLocal(p, usdToLocalRate)), new BigNumber(0))

  return pesos.plus(dollarsLocal).plus(goldLocal).plus(positionsLocal)
}
