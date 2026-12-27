import BigNumber from 'bignumber.js'
import { useCallback } from 'react'
import { formatFiatBalance, getNumberFormatSettings } from 'src/utils/numberFormat'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'

// Same display rule as BalanceCard: Pesos without decimals, other currencies 2, masked when the user hides balances.
export function useMoneyFormat() {
  const hideBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const { decimalSeparator } = getNumberFormatSettings()

  const format = useCallback(
    (value: BigNumber, symbol: string | null) =>
      hideBalances
        ? `XX${decimalSeparator}XX`
        : `${symbol ?? ''}${formatFiatBalance(value, symbol)}`,
    [hideBalances, decimalSeparator]
  )

  return {
    hideBalances,
    local: useCallback(
      (value: BigNumber) => format(value, localCurrencySymbol),
      [format, localCurrencySymbol]
    ),
    usd: useCallback((value: BigNumber) => format(value, LocalCurrencySymbol.USD), [format]),
  }
}
