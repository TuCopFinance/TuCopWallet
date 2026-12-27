import BigNumber from 'bignumber.js'
import { goldPriceIsOldSelector } from 'src/gold/selectors'
import { useXaut0Balance } from 'src/gold/useXaut0Balance'
import { usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { getPositionBalanceLocal } from 'src/positions/getPositionBalanceUsd'
import { positionsByBalanceUsdSelector } from 'src/positions/selectors'
import { useSelector } from 'src/redux/hooks'
import { useCOPm, useDollarUsdBalance, useTotalTokenBalance } from 'src/tokens/hooks'

// Investments on Inicio only count positions of apps integrated in the wallet.
export const SUPPORTED_INVESTMENT_APP_IDS = new Set(['allbridge', 'neeru-vaults'])

export interface MoneyBuckets {
  // False until token balances are loaded; amounts are zero meanwhile.
  loaded: boolean
  pesosLocal: BigNumber
  dollarsUsd: BigNumber
  dollarsLocal: BigNumber
  goldLocal: BigNumber
  // Gold is held but there is no gold price (or rate): goldLocal is 0 and not counted.
  goldPriceMissing: boolean
  // Gold is valued with a real price that may no longer be current.
  goldPriceOld: boolean
  // Dollars are held but there is no dollar rate: dollarsLocal is 0 and not counted.
  dollarsRateMissing: boolean
  investedLocal: BigNumber
  totalLocal: BigNumber
  usdToLocalRate: BigNumber | null
  isEmpty: boolean
}

/**
 * The four Inicio buckets (Pesos, Dolares, Oro, Inversiones) in local currency,
 * built from the same pieces BalanceCard shows.
 */
export function useMoneyBuckets(): MoneyBuckets {
  const totalTokenBalance = useTotalTokenBalance()
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)
  const positions = useSelector(positionsByBalanceUsdSelector)
  const goldPriceUsd = useSelector(
    (state: { gold: { goldPriceUsd: number | null } }) => state.gold.goldPriceUsd
  )
  const goldPriceIsOld = useSelector(goldPriceIsOldSelector)
  const { balance: goldBalance } = useXaut0Balance()
  const copmToken = useCOPm()
  const dollarsUsd = useDollarUsdBalance()

  const pesosLocal = copmToken ? copmToken.balance : new BigNumber(0)
  const dollarsLocal = usdToLocalRate ? dollarsUsd.multipliedBy(usdToLocalRate) : new BigNumber(0)
  const goldLocal =
    goldPriceUsd && usdToLocalRate && !goldBalance.isZero()
      ? new BigNumber(goldPriceUsd).multipliedBy(usdToLocalRate).multipliedBy(goldBalance)
      : new BigNumber(0)
  const investedLocal = positions
    .filter((p) => SUPPORTED_INVESTMENT_APP_IDS.has(p.appId))
    .reduce((sum, p) => sum.plus(getPositionBalanceLocal(p, usdToLocalRate)), new BigNumber(0))
  const totalLocal = pesosLocal.plus(dollarsLocal).plus(goldLocal).plus(investedLocal)

  return {
    loaded: totalTokenBalance !== null,
    pesosLocal,
    dollarsUsd,
    dollarsLocal,
    goldLocal,
    goldPriceMissing: !goldBalance.isZero() && (!goldPriceUsd || !usdToLocalRate),
    goldPriceOld: !goldBalance.isZero() && !!goldPriceUsd && !!usdToLocalRate && goldPriceIsOld,
    dollarsRateMissing: !dollarsUsd.isZero() && !usdToLocalRate,
    investedLocal,
    totalLocal,
    usdToLocalRate: usdToLocalRate ? new BigNumber(usdToLocalRate) : null,
    isEmpty:
      pesosLocal.isZero() && dollarsUsd.isZero() && goldBalance.isZero() && investedLocal.isZero(),
  }
}
