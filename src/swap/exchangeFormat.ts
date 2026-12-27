import BigNumber from 'bignumber.js'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { isDollarsToken, isPesosToken } from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import { getDisplayDecimalsForToken } from 'src/utils/formatting'
import { formatFiatAmount } from 'src/utils/numberFormat'

// COP$100.000 for Pesos, US$24,21 for any dollar, "0,001 EURm" otherwise.
export function exchangeAmountLabel(
  token: Pick<TokenBalance, 'tokenId' | 'symbol'> | undefined,
  amount: BigNumber.Value
) {
  if (isPesosToken(token?.tokenId)) return copLabel(amount)
  if (isDollarsToken(token?.tokenId)) return usdLabel(amount)
  const decimals = getDisplayDecimalsForToken(token)
  return `${new BigNumber(amount).toFormat(decimals, BigNumber.ROUND_DOWN)} ${token?.symbol ?? ''}`
}

// An amount already converted to the user's local currency.
export function localAmountLabel(symbol: LocalCurrencySymbol | null, amount: BigNumber.Value) {
  if (!symbol || symbol === LocalCurrencySymbol.COP) return copLabel(amount)
  return `${symbol}${formatFiatAmount(amount, symbol)}`
}

// Digits the amount keypad allows for a token: none for Pesos, 2 for
// dollars, the token's own decimals otherwise.
export function exchangeInputDecimals(token: Pick<TokenBalance, 'tokenId' | 'decimals'>) {
  if (isPesosToken(token.tokenId)) return 0
  if (isDollarsToken(token.tokenId)) return 2
  return Math.min(token.decimals, 6)
}
