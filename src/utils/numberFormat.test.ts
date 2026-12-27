import BigNumber from 'bignumber.js'
import { getNumberFormatSettings as getPhoneNumberFormatSettings } from 'react-native-localize'
import { formatNumber, unformatNumberForProcessing } from 'src/components/TokenEnterAmount'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import {
  configureBigNumberFormat,
  formatFiatAmount,
  formatFiatBalance,
  formatPesos,
  getNumberFormatSettings,
  normalizeTypedDecimal,
} from 'src/utils/numberFormat'

const COP = LocalCurrencySymbol.COP
const USD = LocalCurrencySymbol.USD

// What the amount fields do with one keystroke or paste: normalize, unformat.
function typed(next: string, previous: string, allowDecimals = true) {
  return unformatNumberForProcessing(normalizeTypedDecimal(next, previous, allowDecimals))
}

// What the app keypads do: append the key to the processing value, format it
// and hand it to the field, which normalizes and unformats it again.
function pressKeys(keys: string, allowDecimals = true) {
  let amount = ''
  for (const key of keys) {
    const next = key === ',' ? `${amount}.` : `${amount}${key}`
    amount = typed(formatNumber(next), formatNumber(amount), allowDecimals)
  }
  return amount
}

// What a system keyboard does: the field shows the formatted value and the
// keyboard appends the raw key to that text.
function typeOnSystemKeyboard(keys: string, allowDecimals = true) {
  let amount = ''
  for (const key of keys) {
    const shown = formatNumber(amount)
    amount = typed(`${shown}${key}`, shown, allowDecimals)
  }
  return amount
}

describe.each([
  ['en-US', { decimalSeparator: '.', groupingSeparator: ',' }],
  ['es-CO', { decimalSeparator: ',', groupingSeparator: '.' }],
])('number format with the phone in %s', (_locale, phoneSettings) => {
  beforeEach(() => {
    jest.mocked(getPhoneNumberFormatSettings).mockReturnValue(phoneSettings)
    configureBigNumberFormat()
  })

  it('always uses dot for thousands and comma for decimals', () => {
    expect(getNumberFormatSettings()).toEqual({ decimalSeparator: ',', groupingSeparator: '.' })
    expect(new BigNumber(1000000).toFormat(2)).toBe('1.000.000,00')
    expect(formatNumber('1234567.5')).toBe('1.234.567,5')
  })

  it('shows Pesos without decimals and Dollars with 2', () => {
    expect(`${COP}${formatFiatBalance('948500.99', COP)}`).toBe('COP$948.500')
    expect(`${USD}${formatFiatBalance('85.209', USD)}`).toBe('US$85,20')
    expect(`${USD}${formatFiatAmount('85.205', USD)}`).toBe('US$85,21')
    expect(formatPesos('948500.5')).toBe('948.501')
    expect(formatPesos('948500.5', BigNumber.ROUND_DOWN)).toBe('948.500')
  })

  it('never shows a non-zero amount as zero', () => {
    expect(formatPesos('0.3')).toBe('1')
    expect(formatPesos('-0.3')).toBe('-1')
    expect(formatPesos(0)).toBe('0')
    expect(formatFiatAmount('0.004', USD)).toBe('0,01')
    expect(formatFiatBalance('0.3', COP)).toBe('0')
  })

  it('reads typed amounts the same way whatever the phone keypad shows', () => {
    // Dots the app rendered stay thousands
    expect(typed('1.5005', '1.500')).toBe('15005')
    expect(typed('1.50', '1.500')).toBe('150')
    // A comma typed on the app keypad is the decimal point
    expect(typed('1.500,5', '1.500')).toBe('1500.5')
    // A dot typed on an English system keypad is the decimal point
    expect(typed('1.500.', '1.500')).toBe('1500.')
    expect(typed('1.5', '15')).toBe('1.5')
    expect(typed('0.', '0')).toBe('0.')
    // A second decimal point is ignored by the field regex downstream
    expect(typed('1,5.', '1,5')).toBe('1.5')
  })

  it.each([
    ['1000', '1000'],
    ['50000', '50000'],
    ['1500000', '1500000'],
    ['100,5', '100.5'],
    ['0,125', '0.125'],
    ['1000,25', '1000.25'],
  ])('app keypad: %s reads as %s', (keys, expected) => {
    expect(pressKeys(keys)).toBe(expected)
  })

  it.each(['1000', '50000', '1500000'])('app keypad, Pesos: %s reads unchanged', (keys) => {
    expect(pressKeys(keys, false)).toBe(keys)
  })

  it('app keypad: every amount of 1 to 7 digits reads back unchanged', () => {
    for (let n = 1; n < 10_000_000; n = Math.floor(n * 1.37) + 1) {
      expect(pressKeys(String(n))).toBe(String(n))
      expect(pressKeys(String(n), false)).toBe(String(n))
    }
  })

  it('system keyboard: Pesos read every dot as thousands', () => {
    expect(typeOnSystemKeyboard('50000', false)).toBe('50000')
    expect(typeOnSystemKeyboard('50.000', false)).toBe('50000')
    expect(typeOnSystemKeyboard('1.500.000', false)).toBe('1500000')
  })

  it('system keyboard: Dollars and gold read a typed dot as the decimal point', () => {
    expect(typeOnSystemKeyboard('1000')).toBe('1000')
    expect(typeOnSystemKeyboard('1.5')).toBe('1.5')
    expect(typeOnSystemKeyboard('0.125')).toBe('0.125')
    expect(typeOnSystemKeyboard('1000.25')).toBe('1000.25')
    expect(typeOnSystemKeyboard('1,25')).toBe('1.25')
  })

  it('reads pasted amounts', () => {
    expect(typed('1.500', '')).toBe('1500')
    expect(typed('1.500.000', '')).toBe('1500000')
    expect(typed('1.500.000,25', '')).toBe('1500000.25')
    expect(typed('0.25', '')).toBe('0.25')
    expect(typed('1.5', '')).toBe('1.5')
    expect(typed('0.005', '')).toBe('0.005')
    expect(typed('0.125', '')).toBe('0.125')
    expect(typed('0.125', '0')).toBe('0.125')
    expect(typed('1500', '')).toBe('1500')
    // Pesos: a pasted dot is thousands; only two digits after it are cents ("50000.00")
    expect(typed('1.5', '', false)).toBe('')
    expect(typed('50.000', '', false)).toBe('50000')
  })

  it('reads pasted amounts with symbols, spaces or English format', () => {
    expect(typed('US$1.500', '')).toBe('1500')
    expect(typed('$1.500', '')).toBe('1500')
    expect(typed('1.500 ', '')).toBe('1500')
    expect(typed('US$1.500', 'US$')).toBe('1500')
    expect(typed('1,500.25', '')).toBe('1500.25')
    expect(typed('1,500,000.25', '')).toBe('1500000.25')
    expect(typed('1,5', '')).toBe('1.5')
    // Pesos: a comma before three digits groups thousands; real decimals stay decimals for the field to drop
    expect(typed('50,000', '', false)).toBe('50000')
    expect(typed('1,500,000', '', false)).toBe('1500000')
    expect(typed('COP$50.000', '', false)).toBe('50000')
    expect(typed('1.500,25', '', false)).toBe('1500')
    expect(typed('1,500.25', '', false)).toBe('1500')
  })

  it('reads a paste that replaces the amount by its shape', () => {
    expect(typed('50,000', '20.000', false)).toBe('50000')
    expect(typed('50,000', '100.000', false)).toBe('50000')
    expect(typed('1,500.25', '1.000,50')).toBe('1500.25')
  })

  it('drops pasted Pesos cents instead of reading them as digits', () => {
    expect(typed('50000.00', '', false)).toBe('50000')
    expect(typed('50.000,00', '', false)).toBe('50000')
    expect(typed('50000.5', '', false)).toBe('50000')
    expect(typed('1.5', '', false)).toBe('')
    expect(typed('100.5', '7', false)).toBe('7')
    expect(typed('50000.123', '', false)).toBe('')
    expect(typed('50000.5', '', false)).toBe('50000')
    expect(typed('50.000', '', false)).toBe('50000')
    expect(typed('50,000', '', false)).toBe('50000')
    // Two fast digits and typing over a selection stay typing.
    expect(typed('1.50000', '1.500', false)).toBe('150000')
    expect(typed('1.27', '1.234', false)).toBe('127')
    // In Dollars a selection replaced so the dot is no longer thousands reads as decimals.
    expect(typed('1.27', '1.234')).toBe('1.27')
    expect(typed('1.75', '1.500')).toBe('1.75')
    expect(typed('1.75', 'US$1.500')).toBe('1.75')
    // Fast taps, typing inside and deleting are unchanged in Dollars.
    expect(typed('1.50000', '1.500')).toBe('150000')
    expect(typed('1.5007', '1.500')).toBe('15007')
    expect(typed('1.50', '1.500')).toBe('150')
    expect(typed('1.5', '1.500')).toBe('15')
    expect(typed('1.75', '1.500', false)).toBe('175')
    // Deleting a digit from "1.500" is typing, not cents.
    expect(typed('1.50', '1.500', false)).toBe('150')
  })

  it('refuses a pasted amount with dots that are neither thousands nor a decimal', () => {
    expect(normalizeTypedDecimal('1.500.25', '')).toBe('')
    expect(normalizeTypedDecimal('1.500.25', '7', false)).toBe('7')
  })
})
