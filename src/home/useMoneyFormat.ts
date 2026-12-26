import BigNumber from 'bignumber.js'
import { useCallback } from 'react'
import { getNumberFormatSettings } from 'react-native-localize'
import { hideWalletBalancesSelector } from 'src/app/selectors'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { getLocalCurrencySymbol } from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'

// Same display rule as BalanceCard: symbol + 2 decimals, masked when the user hides balances.
export function useMoneyFormat() {
  const hideBalances = useSelector(hideWalletBalancesSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const { decimalSeparator } = getNumberFormatSettings()

  const format = useCallback(
    (value: BigNumber, symbol: string | null) =>
      hideBalances ? `XX${decimalSeparator}XX` : `${symbol ?? ''}${value.toFormat(2)}`,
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
