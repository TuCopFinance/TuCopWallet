import BigNumber from 'bignumber.js'
import { copBalanceLabel, copLabel, usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import type { TFunction } from 'i18next'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import type { SwapPriceCost } from 'src/swap/quoteGuards'
import { isDollarsToken, isPesosToken } from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'
import { getDisplayDecimalsForToken } from 'src/utils/formatting'
import { formatFiatAmount, formatFiatBalance } from 'src/utils/numberFormat'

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

// A balance: like exchangeAmountLabel, rounded down so it never shows more than is held.
export function exchangeBalanceLabel(
  token: Pick<TokenBalance, 'tokenId' | 'symbol'> | undefined,
  amount: BigNumber.Value
) {
  if (isPesosToken(token?.tokenId)) return copBalanceLabel(amount)
  if (isDollarsToken(token?.tokenId)) return usdBalanceLabel(amount)
  return exchangeAmountLabel(token, amount)
}

// A balance already converted to the user's local currency, rounded down.
export function localBalanceLabel(symbol: LocalCurrencySymbol | null, amount: BigNumber.Value) {
  if (!symbol || symbol === LocalCurrencySymbol.COP) return copBalanceLabel(amount)
  return `${symbol}${formatFiatBalance(amount, symbol)}`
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

// "Al menos 3,2% (COP$6.400)" while the loss is our own lower bound,
// "3,2% (COP$6.400)" once the backend measured it.
export function priceCostLabel(
  t: TFunction,
  cost: SwapPriceCost,
  token: Pick<TokenBalance, 'tokenId' | 'symbol'> | undefined
): string {
  const values = {
    percent: new BigNumber(cost.percent).toFormat(1),
    amount: exchangeAmountLabel(token, cost.amount),
  }
  return t(
    cost.measured ? 'swapFlow.review.priceCostValue' : 'swapFlow.review.priceCostAtLeast',
    values
  )
}
