import React from 'react'
import NumberKeypad from 'src/components/NumberKeypad'
import { formatNumber } from 'src/components/TokenEnterAmount'

interface Props {
  // Amount in processing format ("1234.5"), as useEnterAmount keeps it.
  amount: string
  // Receives the amount formatted with the device separators, ready for
  // useEnterAmount's handleAmountInputChange.
  onChange(formatted: string): void
  allowDecimal: boolean
  compact?: boolean
  testID?: string
}

// In-app keypad for amount steps: always visible, no system keyboard. The
// decimal key is hidden when the currency has no decimals (Pesos).
export default function AmountKeypad({ amount, onChange, allowDecimal, compact, testID }: Props) {
  const set = (next: string) => onChange(next === '' ? '' : formatNumber(next))
  return (
    <NumberKeypad
      testID={testID}
      compact={compact}
      onDigitPress={(digit) => set(amount === '0' ? `${digit}` : `${amount}${digit}`)}
      onBackspacePress={() => set(amount.slice(0, -1))}
      onBackspaceLongPress={() => set('')}
      decimalSeparator={allowDecimal ? formatNumber('.') : undefined}
      onDecimalPress={
        allowDecimal
          ? () => {
              if (!amount.includes('.')) set(amount ? `${amount}.` : '0.')
            }
          : undefined
      }
    />
  )
}
