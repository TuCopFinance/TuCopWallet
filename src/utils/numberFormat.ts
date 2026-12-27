import BigNumber from 'bignumber.js'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'

// Product decision 2026-12-26: Colombian separators in the whole app whatever
// the phone's locale (COP$948.500, US$85,20). Display and amount parsing both
// read the separators from here so "1.500" is always one thousand five hundred.
export const DECIMAL_SEPARATOR = ','
export const GROUPING_SEPARATOR = '.'

export function getNumberFormatSettings() {
  return { decimalSeparator: DECIMAL_SEPARATOR, groupingSeparator: GROUPING_SEPARATOR }
}

export function configureBigNumberFormat() {
  BigNumber.config({
    EXPONENTIAL_AT: 1e9, // toString almost never returns exponential notation
    FORMAT: {
      decimalSeparator: DECIMAL_SEPARATOR,
      groupSeparator: GROUPING_SEPARATOR,
      groupSize: 3,
    },
  })
}

export const PESOS_DISPLAY_DECIMALS = 0
export const FIAT_DISPLAY_DECIMALS = 2

export function fiatDisplayDecimals(symbol?: string | null) {
  return symbol === LocalCurrencySymbol.COP ? PESOS_DISPLAY_DECIMALS : FIAT_DISPLAY_DECIMALS
}

// Balances are rounded down so the app never shows more than the person has.
export function formatFiatBalance(value: BigNumber.Value, symbol?: string | null) {
  return new BigNumber(value).toFormat(fiatDisplayDecimals(symbol), BigNumber.ROUND_DOWN)
}

// Amounts, fees and prices: nearest, and a non-zero amount under the smallest
// unit shows as that unit (a fee under one peso reads COP$1, never COP$0).
export function formatFiatAmount(value: BigNumber.Value, symbol?: string | null) {
  const decimals = fiatDisplayDecimals(symbol)
  const amount = new BigNumber(value)
  const unit = new BigNumber(10).pow(-decimals)
  if (!amount.isZero() && amount.abs().isLessThan(unit)) {
    return `${amount.isNegative() ? '-' : ''}${unit.toFormat(decimals)}`
  }
  return amount.toFormat(decimals)
}

function interpretPastedDots(segment: string) {
  if (/^\d{1,3}(\.\d{3})+$/.test(segment)) return segment
  const dots = segment.split(GROUPING_SEPARATOR).length - 1
  return dots === 1 ? segment.replace(GROUPING_SEPARATOR, DECIMAL_SEPARATOR) : segment
}

/**
 * Phones set to English show "." on the system decimal keypad. Every dot the
 * app itself rendered is a thousands separator; a dot the person just typed
 * (or a pasted "1.5") is their decimal point. Returns `next` with that dot
 * turned into the Colombian decimal comma, ready for the usual unformat step.
 */
export function normalizeTypedDecimal(next: string, previous: string) {
  if (!next.includes(GROUPING_SEPARATOR) || next.includes(DECIMAL_SEPARATOR)) return next
  let start = 0
  while (start < previous.length && start < next.length && previous[start] === next[start]) {
    start++
  }
  let endNext = next.length
  let endPrevious = previous.length
  while (
    endNext > start &&
    endPrevious > start &&
    previous[endPrevious - 1] === next[endNext - 1]
  ) {
    endNext--
    endPrevious--
  }
  const inserted = next.slice(start, endNext)
  if (!inserted.includes(GROUPING_SEPARATOR)) return next
  const interpreted =
    inserted === GROUPING_SEPARATOR ? DECIMAL_SEPARATOR : interpretPastedDots(inserted)
  return `${next.slice(0, start)}${interpreted}${next.slice(endNext)}`
}

export function formatPesos(value: BigNumber.Value) {
  return formatFiatAmount(value, LocalCurrencySymbol.COP)
}
