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

// Amounts, fees and prices: nearest by default, and a non-zero amount under
// the smallest unit shows as that unit (a fee under one peso reads COP$1,
// never COP$0).
export function formatFiatAmount(
  value: BigNumber.Value,
  symbol?: string | null,
  roundingMode: BigNumber.RoundingMode = BigNumber.ROUND_HALF_UP
) {
  const decimals = fiatDisplayDecimals(symbol)
  const amount = new BigNumber(value)
  const unit = new BigNumber(10).pow(-decimals)
  if (!amount.isZero() && amount.abs().isLessThan(unit)) {
    return `${amount.isNegative() ? '-' : ''}${unit.toFormat(decimals)}`
  }
  return amount.toFormat(decimals, roundingMode)
}

function groupDigits(digits: string) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, GROUPING_SEPARATOR)
}

// "1.000" or "50.000.000": exactly how the app itself paints a whole number,
// so every dot in it is a thousands separator (the app keypads and the
// formatted field value always look like this).
function isAppGrouped(text: string) {
  const digits = text.replaceAll(GROUPING_SEPARATOR, '')
  // A leading zero ("0.125") is never how the app paints thousands.
  return /^[1-9]\d*$/.test(digits) && groupDigits(digits) === text
}

function interpretPastedDots(segment: string) {
  if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(segment)) return segment
  const dots = segment.split(GROUPING_SEPARATOR).length - 1
  return dots === 1 ? segment.replace(GROUPING_SEPARATOR, DECIMAL_SEPARATOR) : segment
}

/**
 * Phones set to English show "." on the system decimal keypad. Rule:
 * - Pesos (no decimals, `allowDecimals` false): a dot is always thousands.
 * - Text shaped like the app's own grouping ("1.000", "50.000") is thousands.
 *   The app keypads always send that shape.
 * - Otherwise, for Dollars and gold: a dot the person just typed on the system
 *   keyboard is their decimal point ("1." then "1.5"), and a pasted value with
 *   one dot not followed by exactly three digits ("0.25", "1.5") is decimal.
 *   Thousands never need typing: the app adds them.
 * Returns `next` with that dot turned into the Colombian decimal comma, ready
 * for the usual unformat step.
 */
// Symbols, spaces and letters a paste can carry ("US$1.500 ") are not part of the number.
function keepNumberChars(text: string) {
  return text.replace(/[^0-9.,]/g, '')
}

// A pasted amount in English format, rewritten in Colombian format, or null.
// "1,500.25": commas group and the dot is the decimal point. Pesos: "50,000"
// is fifty thousand, since a comma never starts Pesos decimals before 3 digits.
function englishToColombian(text: string, allowDecimals: boolean) {
  const lastComma = text.lastIndexOf(',')
  const lastDot = text.lastIndexOf(GROUPING_SEPARATOR)
  if (lastComma !== -1 && lastDot > lastComma && text.split(GROUPING_SEPARATOR).length === 2) {
    return text.replaceAll(',', '').replace(GROUPING_SEPARATOR, DECIMAL_SEPARATOR)
  }
  if (!allowDecimals && lastDot === -1 && /^\d{1,3}(,\d{3})+$/.test(text)) {
    return text.replaceAll(',', '')
  }
  return null
}

// A pasted text read by its shape, or null to read it like typing.
function readPastedShape(next: string, previous: string, allowDecimals: boolean) {
  const english = englishToColombian(next, allowDecimals)
  if (english !== null) return allowDecimals ? english : english.split(DECIMAL_SEPARATOR)[0]
  if (!allowDecimals) {
    // Pesos cents ("50000.00", "50000.5", "50.000,00") are dropped, never read as more digits.
    // One digit counts as cents only after 4 or more digits.
    const englishCents = /^(\d+)\.\d{2}$/.exec(next) ?? /^(\d{4,})\.\d$/.exec(next)
    if (englishCents) return englishCents[1]
    const colombianCents = /^(\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/.exec(next)
    if (colombianCents) return colombianCents[1]
    // Any other dot that is not thousands ("1.5", "100.5", "50000.123") has no safe reading.
    if (next.includes(GROUPING_SEPARATOR) && !/^\d{1,3}(\.\d{3})+$/.test(next)) return previous
  }
  // "1.500.25": no reading is safe, so the paste is refused.
  if (next.split(GROUPING_SEPARATOR).length > 2 && !/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(next)) {
    return previous
  }
  return null
}

export function normalizeTypedDecimal(rawNext: string, rawPrevious: string, allowDecimals = true) {
  const next = keepNumberChars(rawNext)
  const previous = keepNumberChars(rawPrevious)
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
  // Typing inserts one character, deletes, or puts digits only (fast taps, typing over a
  // selection); anything else (a paste with separators) is read by shape.
  const inserted = next.slice(start, endNext)
  const digitsOnly = !/[.,]/.test(inserted)
  // Digits put over a selection that leave a dot which is no longer thousands ("1.75"
  // pasted over "1.500" diffs as "7" over "00") are a paste in Dollars, read whole.
  const brokenGrouping =
    allowDecimals &&
    endPrevious > start &&
    next.includes(GROUPING_SEPARATOR) &&
    !next.includes(DECIMAL_SEPARATOR) &&
    !isAppGrouped(next)
  const typing =
    (endPrevious === start ? endNext - start <= 1 : endNext === start) ||
    (digitsOnly && !brokenGrouping)
  if (!typing) {
    const pasted = readPastedShape(next, previous, allowDecimals)
    if (pasted !== null) return pasted
  }
  if (!next.includes(GROUPING_SEPARATOR) || next.includes(DECIMAL_SEPARATOR)) return next
  if (!allowDecimals || isAppGrouped(next)) return next
  if (!typing && digitsOnly) return interpretPastedDots(next)
  if (!inserted.includes(GROUPING_SEPARATOR)) return next
  const interpreted =
    inserted === GROUPING_SEPARATOR ? DECIMAL_SEPARATOR : interpretPastedDots(inserted)
  return `${next.slice(0, start)}${interpreted}${next.slice(endNext)}`
}

export function formatPesos(
  value: BigNumber.Value,
  roundingMode: BigNumber.RoundingMode = BigNumber.ROUND_HALF_UP
) {
  return formatFiatAmount(value, LocalCurrencySymbol.COP, roundingMode)
}
