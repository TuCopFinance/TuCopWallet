// The amount of an error field such as `minimum`, which comes as Money; a
// plain string or number is taken as it is.
export function moneyAmountOf(value: unknown): string | undefined {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (value && typeof value === 'object' && 'amount' in value) {
    const amount = (value as { amount: unknown }).amount
    if (typeof amount === 'string' || typeof amount === 'number') return String(amount)
  }
  return undefined
}
