import { normalizeTypedDecimal } from 'src/utils/numberFormat'
// Client-side validators + sanitizers for TuCOPRamp form fields. The server
// is always the source of truth (each POST re-validates and returns 400 with
// a specific code); these mirror the server rules so the wallet can:
//  - Disable the submit button until the input shape is plausible.
//  - Show a targeted helper text under each invalid field.
//  - Strip characters the server would reject (letters in a numeric field,
//    control chars in a name, etc.) as the user types, so paste-from-browser
//    does not sneak them through.

// --------------- length caps ---------------

// The single "Nombre completo" field: names and surnames as on the document,
// including compound apellidos like "de la Rosa". Stops a pasted paragraph.
export const MAX_FULL_NAME_LENGTH = 120

// Colombian bank account numbers are typically 10-11 digits; a few
// cooperativa / cuenta corriente formats go up to ~16. 20 is a comfortable
// upper bound that still catches obvious garbage without turning away real
// accounts.
export const MIN_ACCOUNT_NUMBER_LENGTH = 4
export const MAX_ACCOUNT_NUMBER_LENGTH = 20

// Bre-B key spec (per placeholder text): cedula, celular, correo, or a
// personal alias starting with @. Server accepts up to 100 chars; we keep
// the same cap and validate the four allowed shapes.
export const MIN_BREB_KEY_LENGTH = 3
export const MAX_BREB_KEY_LENGTH = 100

// Document-type validation (CC / CE / NUIP / NIT / PAS / PPT) lives in
// src/tucopramp/limits.ts alongside the server-driven amount limits, since
// both are Ramp-authoritative rules the wallet mirrors. Import from there:
//   import { DocumentType, DOCUMENT_TYPES, MAX_DOCUMENT_LENGTH,
//            isValidDocument, sanitizeDocument, getDocumentKeyboardType,
//            getDocumentAutoCapitalize } from 'src/tucopramp/limits'

// --------------- email ---------------

// Simple RFC-lite regex: local part with no spaces + @ + domain with a dot.
// Deliberately not the full RFC 5321 regex which is enormous and rejects
// legitimate addresses. Server does the deep validation.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 254) return false
  return EMAIL_REGEX.test(trimmed)
}

// --------------- person names ---------------

// Unicode letters (\p{L}) + space + hyphen + apostrophe. Covers compound
// names like "María-José", "d'Angelo", "Núñez", "François". Rejects
// digits, emojis, symbols, punctuation other than the three above.
const NAME_CHAR_REGEX = /^[\p{L}\s'-]+$/u

// Strips any character not allowed in a person name and truncates. Applied on
// every keystroke so paste from a source with emojis or symbols gets cleaned
// before the caret advances.
export function sanitizeFullName(value: string): string {
  return value.replace(/[^\p{L}\s'-]/gu, '').slice(0, MAX_FULL_NAME_LENGTH)
}

// The ramp refuses a full_name of fewer than two words (full_name_incomplete).
export function isValidFullName(value: string): boolean {
  const words = value.trim().split(/\s+/).filter(Boolean)
  return words.length >= 2 && words.every((w) => NAME_CHAR_REGEX.test(w))
}

export function normalizeFullName(value: string): string {
  return value.trim().split(/\s+/).filter(Boolean).join(' ')
}

// --------------- digits-only fields (cedula, bank account number) ---------------

// Strip non-digits and truncate. Used by cedula (max 10) and bank account
// number (max 20). Handles paste of masked / spaced numbers like
// "10.234.567-8" -> "1023456 78" -> "1023456578".
export function sanitizeDigits(value: string, max: number): string {
  return value.replace(/\D/g, '').slice(0, max)
}

export function isValidBankAccountNumber(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length < MIN_ACCOUNT_NUMBER_LENGTH || trimmed.length > MAX_ACCOUNT_NUMBER_LENGTH) {
    return false
  }
  return /^\d+$/.test(trimmed)
}

// --------------- Bre-B key ---------------

// The Bre-B directory accepts any of these 4 shapes as an alias to a
// bank account. Server re-validates and confirms the recipient before
// the transfer completes; we reject anything that does not match one of
// the four shapes so the button does not enable on garbage input.
const BREB_CEDULA_REGEX = /^\d{6,10}$/
const BREB_CELULAR_REGEX = /^(?:\+?57)?3\d{9}$/
const BREB_ALIAS_REGEX = /^@[A-Za-z0-9._-]+$/

export type BreBKeyKind = 'cedula' | 'celular' | 'email' | 'alias' | null

export function detectBreBKeyKind(value: string): BreBKeyKind {
  const trimmed = value.trim().replace(/\s+/g, '')
  if (trimmed.length === 0) return null
  if (BREB_ALIAS_REGEX.test(trimmed)) return 'alias'
  if (trimmed.includes('@')) return isValidEmail(trimmed) ? 'email' : null
  // Check celular BEFORE cedula because both are digit-only strings. In
  // Colombia every celular is 10 digits starting with 3 (optionally +57);
  // a 10-digit cedula that happens to also start with 3 is ambiguous
  // client-side (server resolves via the Bre-B directory), so we favor
  // the celular reading — the more common shape for Bre-B keys.
  if (BREB_CELULAR_REGEX.test(trimmed)) return 'celular'
  if (BREB_CEDULA_REGEX.test(trimmed)) return 'cedula'
  return null
}

export function isValidBreBKey(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length < MIN_BREB_KEY_LENGTH || trimmed.length > MAX_BREB_KEY_LENGTH) {
    return false
  }
  return detectBreBKeyKind(trimmed) !== null
}

// --------------- amounts ---------------

// COP amounts are whole pesos. 12 digits (hundreds of billions) is far above
// any order limit and keeps Number() exact.
const MAX_AMOUNT_DIGITS = 12

// Keep digits only, so "100.000", "100,000" and "100 000" all become
// "100000" instead of 100 / NaN. Leading zeros are dropped.
export function sanitizeAmountDigits(value: string): string {
  return value.replace(/\D/g, '').replace(/^0+/, '').slice(0, MAX_AMOUNT_DIGITS)
}

// A typed or pasted Pesos amount ("50.000,00", "50,000", "COP$1.500") as digits only.
export function readPesosAmount(text: string, previousDigits: string): string {
  const previous = previousDigits ? formatAmountDigits(previousDigits) : ''
  return sanitizeAmountDigits(normalizeTypedDecimal(text, previous, false).split(',')[0])
}

// Render a digits-only amount with es-CO thousands separators (dots) for the
// input field: "1500000" -> "1.500.000". Done by hand rather than through
// Intl so the output does not depend on the engine's ICU data.
export function formatAmountDigits(digits: string): string {
  if (digits.length === 0) return ''
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

// Parse a digits-only amount into a number (0 when empty).
export function parseAmountDigits(digits: string): number {
  return digits.length === 0 ? 0 : Number(digits)
}
