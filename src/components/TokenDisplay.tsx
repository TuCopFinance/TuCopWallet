import BigNumber from 'bignumber.js'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleProp, Text, TextStyle } from 'react-native'
import { APPROX_SYMBOL } from 'src/components/TokenEnterAmount'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend'
import { LocalCurrencyCode, LocalCurrencySymbol } from 'src/localCurrency/consts'
import {
  getLocalCurrencyCode,
  getLocalCurrencySymbol,
  usdToLocalCurrencyRateSelector,
} from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'
import { useTokenInfo } from 'src/tokens/hooks'
import { LocalAmount } from 'src/transactions/types'
import { formatFiatBalance, formatPesos } from 'src/utils/numberFormat'
import networkConfig from 'src/web3/networkConfig'

const DEFAULT_DISPLAY_DECIMALS = 2
const GOLD_DISPLAY_DECIMALS = 6

function calculateDecimalsToShow(value: BigNumber, isGold: boolean = false) {
  // Gold always shows 6 decimals due to small amounts
  if (isGold) {
    return GOLD_DISPLAY_DECIMALS
  }

  const exponent = value?.e ?? 0
  if (exponent >= 0) {
    return DEFAULT_DISPLAY_DECIMALS
  }

  return Math.abs(exponent) + 1
}

// Formats |value| so that it shows at least 2 significant figures and at least 2 decimal places without trailing zeros.
export function formatValueToDisplay(
  value: BigNumber,
  isGold: boolean = false,
  roundingMode: BigNumber.RoundingMode = BigNumber.ROUND_HALF_UP
) {
  let decimals = calculateDecimalsToShow(value, isGold)
  let text = value.toFormat(decimals, roundingMode)
  // For gold, keep trailing zeros to always show 6 decimals
  const minDecimals = isGold ? GOLD_DISPLAY_DECIMALS : 2
  while (text[text.length - 1] === '0' && decimals-- > minDecimals) {
    text = text.substring(0, text.length - 1)
  }
  return text
}

// A token amount: Pesos whole, gold with 6 decimals, the rest like formatValueToDisplay.
export function formatTokenAmountToDisplay(value: BigNumber, symbol?: string | null) {
  if (symbol === 'COPm') return formatPesos(value)
  return formatValueToDisplay(value, symbol === 'XAUt0')
}

// A value already in the local currency: Pesos without decimals, any other
// currency like formatValueToDisplay.
export function formatLocalValueToDisplay(value: BigNumber, symbol?: string | null) {
  return symbol === LocalCurrencySymbol.COP ? formatPesos(value) : formatValueToDisplay(value)
}

export const getTokenSymbol = (t: any, symbol: string | undefined, tokenId?: string) => {
  const symbols: Record<string, string> = {
    COPm: t('assets.pesos'),
    cCOP: t('assets.pesos'),
    'USD₮': t('assets.dollars'),
    USDT: t('assets.dollars'),
    USDt: t('assets.dollars'),
    USDC: t('assets.dollars'),
    USDm: t('assets.dollars'),
    USAT: t('assets.dollars'),
    Dolares: t('assets.dollars'),
    XAUt0: t('assets.gold'),
  }

  if (symbol && symbol in symbols) {
    return symbols[symbol]
  }

  // Fallback: check by tokenId for known tokens
  if (tokenId) {
    if (
      tokenId === networkConfig.xaut0TokenId ||
      tokenId.toLowerCase().includes('0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff')
    ) {
      return t('assets.gold')
    }
    if (tokenId === networkConfig.copmTokenId) {
      return t('assets.pesos')
    }
    if (
      tokenId === networkConfig.usdtTokenId ||
      tokenId === networkConfig.usdcTokenId ||
      tokenId === networkConfig.usdmTokenId ||
      (networkConfig.usatTokenId && tokenId === networkConfig.usatTokenId)
    ) {
      return t('assets.dollars')
    }
  }

  return symbol
}

interface Props {
  amount: BigNumber.Value
  tokenId?: string
  showSymbol?: boolean
  showLocalAmount?: boolean
  hideSign?: boolean
  showApprox?: boolean
  showExplicitPositiveSign?: boolean
  localAmount?: LocalAmount
  style?: StyleProp<TextStyle>
  testID?: string
  errorFallback?: string
  // A balance rounds down, so it never shows more than the person holds.
  // Totals, fees and movements round to the nearest unit.
  balance?: boolean
}

function TokenDisplay({
  amount,
  tokenId,
  showLocalAmount = true,
  showSymbol = true,
  showExplicitPositiveSign = false,
  hideSign = false,
  showApprox = false,
  localAmount,
  style,
  testID,
  errorFallback = '-',
  balance = false,
}: Props) {
  const { t } = useTranslation()
  const roundingMode = balance ? BigNumber.ROUND_DOWN : BigNumber.ROUND_HALF_UP
  const tokenInfo = useTokenInfo(tokenId)
  const localCurrencyExchangeRate = useSelector(usdToLocalCurrencyRateSelector)
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol)
  const localCurrencyCode = useSelector(getLocalCurrencyCode)

  // Check if this is a gold token (XAUt0) by tokenId or address
  const isGoldToken =
    tokenId === networkConfig.xaut0TokenId ||
    tokenId?.toLowerCase().includes('0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff') ||
    tokenInfo?.symbol === 'XAUt0'

  // The synthetic virtual "Dolares" aggregator never lives in the Redux
  // token store, so `tokenInfo` is undefined. Hard-code priceUsd = 1 (USD)
  // and treat it as known so the picker shows "4.67 Dolares" / "COP$X"
  // instead of "-" / "Precio no disponible".
  const isVirtualDolares = tokenId === DOLARES_VIRTUAL_TOKEN_ID
  // Fall back to lastKnownPriceUsd so a transient upstream degradation (backend
  // temporarily returns null for CELO / native fee currency) doesn't render the
  // fee row as "-" while the tokens saga polls the next value. Mirrors the
  // pattern the swap / send balance selectors use (see tokens/selectors.ts).
  const effectivePriceUsd = isVirtualDolares
    ? new BigNumber(1)
    : (tokenInfo?.priceUsd ?? tokenInfo?.lastKnownPriceUsd ?? null)

  // COPm with COP currency should be 1:1 (avoid USD conversion rounding)
  const isCopmWithCopCurrency =
    (tokenId === networkConfig.copmTokenId || tokenInfo?.symbol === 'COPm') &&
    localCurrencyCode === LocalCurrencyCode.COP

  // For gold tokens, we can show the amount even without full token info
  const hasSymbolOrIsKnownToken =
    tokenInfo?.symbol ||
    isGoldToken ||
    isVirtualDolares ||
    tokenId === networkConfig.copmTokenId ||
    tokenId === networkConfig.usdtTokenId

  const showError = showLocalAmount
    ? !localAmount && !isCopmWithCopCurrency && (!effectivePriceUsd || !localCurrencyExchangeRate)
    : !hasSymbolOrIsKnownToken

  const amountInUsd = effectivePriceUsd?.multipliedBy(amount)
  // For COPm with COP local currency, use token amount directly (1:1)
  const amountInLocalCurrency = isCopmWithCopCurrency
    ? new BigNumber(amount)
    : localAmount
      ? new BigNumber(localAmount.value)
      : new BigNumber(localCurrencyExchangeRate ?? 0).multipliedBy(amountInUsd ?? 0)
  const fiatSymbol = localAmount
    ? LocalCurrencySymbol[localAmount.currencyCode as LocalCurrencyCode]
    : localCurrencySymbol

  const amountToShow = showLocalAmount ? amountInLocalCurrency : new BigNumber(amount)
  const isPesosAmount = showLocalAmount
    ? fiatSymbol === LocalCurrencySymbol.COP
    : tokenId === networkConfig.copmTokenId || tokenInfo?.symbol === 'COPm'

  const sign = hideSign ? '' : amountToShow.isNegative() ? '-' : showExplicitPositiveSign ? '+' : ''
  const amountFallback = '--'

  return (
    <Text style={style} testID={testID}>
      {showError ? (
        errorFallback
      ) : (
        <>
          {showApprox && `${APPROX_SYMBOL} `}
          {sign}
          {showLocalAmount && fiatSymbol}
          {amountToShow.isNaN()
            ? amountFallback
            : isPesosAmount
              ? balance
                ? formatFiatBalance(amountToShow.absoluteValue(), LocalCurrencySymbol.COP)
                : formatPesos(amountToShow.absoluteValue())
              : formatValueToDisplay(
                  amountToShow.absoluteValue(),
                  isGoldToken && !showLocalAmount,
                  roundingMode
                )}
          {!showLocalAmount &&
            showSymbol &&
            ` ${getTokenSymbol(t, isVirtualDolares ? 'Dolares' : tokenInfo?.symbol, tokenId) ?? ''}`}
        </>
      )}
    </Text>
  )
}

export default TokenDisplay
