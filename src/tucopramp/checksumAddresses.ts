import { getAddress, isAddress } from 'viem'

// We send EIP-55 addresses in request bodies for consistency. Redux and the keychain
// keep the wallet in lower case, so every body is normalised here, right
// before it is serialised and signed. Only 0x addresses change: a Stellar
// account id in the same field is kept as written.
const ADDRESS_FIELDS = new Set([
  'address',
  'wallet_address',
  'return_address',
  'sender_address',
  'refund_address',
])

export function checksumAddressFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => checksumAddressFields(item)) as T
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value as Record<string, unknown>)) {
    out[key] =
      ADDRESS_FIELDS.has(key) && typeof field === 'string' && isAddress(field, { strict: false })
        ? getAddress(field)
        : checksumAddressFields(field)
  }
  return out as T
}
