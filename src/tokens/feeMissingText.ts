import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { localAmountLabel } from 'src/swap/exchangeFormat'
import { TokenBalance } from 'src/tokens/slice'
import { convertTokenToLocalAmount, getTokenDisplayName } from 'src/tokens/utils'

export interface FeeShortfall {
  feeCurrency: TokenBalance
  amount: BigNumber
}

// CELO is never shown in the app; with nothing else to name, say Pesos or Dolares.
const FALLBACK_FEE_SYMBOLS = ['COPm', 'USDm']

export function feeCoinsLabel(symbols: string[], orWord: string): string {
  const visible = symbols.filter((symbol) => symbol.toUpperCase() !== 'CELO')
  const source = visible.length > 0 ? visible : FALLBACK_FEE_SYMBOLS
  const names = [...new Set(source.map(getTokenDisplayName))]
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} ${orWord} ${names[names.length - 1]}`
}

export function feeMissingText(
  t: TFunction,
  {
    feeSymbols,
    shortfall,
    usdToLocalRate,
    localCurrencySymbol,
  }: {
    feeSymbols: string[]
    shortfall?: FeeShortfall
    usdToLocalRate: string | null
    localCurrencySymbol: LocalCurrencySymbol | null
  }
): string {
  const local = shortfall
    ? convertTokenToLocalAmount({
        tokenAmount: shortfall.amount,
        tokenInfo: shortfall.feeCurrency,
        usdToLocalRate,
      })
    : null
  if (shortfall && local && local.gt(0)) {
    const isCop = !localCurrencySymbol || localCurrencySymbol === LocalCurrencySymbol.COP
    const rounded = isCop
      ? local.integerValue(BigNumber.ROUND_UP)
      : local.decimalPlaces(2, BigNumber.ROUND_UP)
    return t('feeMissing.withAmount', {
      amount: localAmountLabel(localCurrencySymbol, rounded),
      coin: getTokenDisplayName(shortfall.feeCurrency.symbol),
    })
  }
  return t('feeMissing.withoutAmount', { coins: feeCoinsLabel(feeSymbols, t('or')) })
}
