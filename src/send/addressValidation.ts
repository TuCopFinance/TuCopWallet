import { isAddress } from 'viem'

export const ADDRESS_LENGTH = 42

export type SendAddressError = 'empty' | 'missingChars' | 'tooLong' | 'invalid' | 'ownAddress'

export type SendAddressValidation =
  | { valid: true; address: string }
  | { valid: false; error: SendAddressError; count?: number }

export function validateSendAddress(
  input: string,
  ownAddress: string | null | undefined
): SendAddressValidation {
  const value = input.trim()
  if (!value) {
    return { valid: false, error: 'empty' }
  }
  if (!/^0x[0-9a-fA-F]*$/.test(value)) {
    return { valid: false, error: 'invalid' }
  }
  if (value.length < ADDRESS_LENGTH) {
    return { valid: false, error: 'missingChars', count: ADDRESS_LENGTH - value.length }
  }
  if (value.length > ADDRESS_LENGTH) {
    return { valid: false, error: 'tooLong', count: value.length - ADDRESS_LENGTH }
  }
  // Mixed case means the sender copied a checksummed address, so a typo in it
  // must fail the EIP-55 checksum. All-lower and all-upper input carry no checksum.
  const hex = value.slice(2)
  const mixedCase = /[a-f]/.test(hex) && /[A-F]/.test(hex)
  if (!isAddress(value, { strict: mixedCase })) {
    return { valid: false, error: 'invalid' }
  }
  if (ownAddress && value.toLowerCase() === ownAddress.toLowerCase()) {
    return { valid: false, error: 'ownAddress' }
  }
  return { valid: true, address: value.toLowerCase() }
}

export interface LookalikeRecipient {
  address: string
  name: string | null
  source: 'saved' | 'recent'
}

const lookalikeKey = (address: string) => {
  const lower = address.toLowerCase()
  return `${lower.slice(2, 6)}:${lower.slice(-4)}`
}

// Another known address that starts and ends like this one (first 4 hex
// characters after 0x and last 4), the usual shape of an address-poisoning
// copy. Saved names win over recents.
export function findLookalikeRecipient(
  address: string,
  saved: Array<{ address: string; name: string }>,
  recents: Array<{ address?: string | null }>
): LookalikeRecipient | null {
  const lower = address.toLowerCase()
  const key = lookalikeKey(lower)
  const savedMatch = saved.find(
    (item) => item.address.toLowerCase() !== lower && lookalikeKey(item.address) === key
  )
  if (savedMatch) {
    return { address: savedMatch.address.toLowerCase(), name: savedMatch.name, source: 'saved' }
  }
  const recentMatch = recents.find(
    (item) =>
      !!item.address && item.address.toLowerCase() !== lower && lookalikeKey(item.address) === key
  )
  if (recentMatch?.address) {
    return { address: recentMatch.address.toLowerCase(), name: null, source: 'recent' }
  }
  return null
}
