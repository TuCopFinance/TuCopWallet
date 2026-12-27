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
function typed(next: string, previous: string) {
  return unformatNumberForProcessing(normalizeTypedDecimal(next, previous))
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

  it('reads pasted amounts', () => {
    expect(typed('1.500', '')).toBe('1500')
    expect(typed('1.500.000', '')).toBe('1500000')
    expect(typed('1.500.000,25', '')).toBe('1500000.25')
    expect(typed('0.25', '')).toBe('0.25')
    expect(typed('1.5', '')).toBe('1.5')
    expect(typed('1500', '')).toBe('1500')
  })
})
