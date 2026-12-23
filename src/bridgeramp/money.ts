// An error field such as `minimum` or `limit`, which comes as Money; a plain
// string or number is taken as an amount with no asset.
export interface MoneyValue {
  amount: string
  asset?: string
}

export function moneyOf(value: unknown): MoneyValue | undefined {
  if (typeof value === 'string' || typeof value === 'number') return { amount: String(value) }
  if (value && typeof value === 'object' && 'amount' in value) {
    const { amount, asset } = value as { amount: unknown; asset?: unknown }
    if (typeof amount !== 'string' && typeof amount !== 'number') return undefined
    return { amount: String(amount), ...(typeof asset === 'string' ? { asset } : {}) }
  }
  return undefined
}
