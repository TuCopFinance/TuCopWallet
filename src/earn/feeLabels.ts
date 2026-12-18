import BigNumber from 'bignumber.js'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import { usdToCop } from 'src/earn/investments'
import { getTokenDisplayName } from 'src/tokens/utils'
import { getFeeCurrencyAndAmounts, PreparedTransactionsResult } from 'src/viem/prepareTransactions'

export interface FeeLabels {
  estimated: string
  max: string
  paidInPesos: boolean
}

// Network fee of prepared transactions, in COP$ when the Pesos price is
// known, else in US$.
export function feeLabels(
  prepared: PreparedTransactionsResult | undefined | null,
  copm?: { priceUsd: BigNumber | null; lastKnownPriceUsd: BigNumber | null } | null
): FeeLabels | null {
  const { estimatedFeeAmount, maxFeeAmount, feeCurrency } = getFeeCurrencyAndAmounts(
    prepared ?? undefined
  )
  if (!estimatedFeeAmount || !maxFeeAmount || !feeCurrency) return null
  const label = (amount: BigNumber) => {
    const usd = amount.times(feeCurrency.priceUsd ?? 0)
    const cop = usdToCop(usd, copm)
    return cop ? copLabel(cop.integerValue(BigNumber.ROUND_UP)) : usdLabel(BigNumber.max(usd, 0.01))
  }
  return {
    estimated: label(estimatedFeeAmount),
    max: label(maxFeeAmount),
    paidInPesos: getTokenDisplayName(feeCurrency.symbol) === 'Pesos',
  }
}
