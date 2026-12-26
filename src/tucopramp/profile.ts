import type { MeResponse } from 'src/tucopramp/types'

// persons_count above 1: several people sign with this wallet, so the
// profile names nobody and nothing may be prefilled from it.
export function isSharedWalletProfile(profile: MeResponse | null | undefined): boolean {
  return (profile?.persons_count ?? 1) > 1
}

// Applied to every /me answer before it is stored, so a shared wallet keeps
// no person's data even if a field comes back filled.
export function sanitizeMeResponse(me: MeResponse): MeResponse {
  if (!isSharedWalletProfile(me)) return me
  return {
    user_id: null,
    full_name: null,
    document_type: null,
    cedula_last_4: null,
    primary_email: null,
    primary_phone: null,
    wallets_count: null,
    persons_count: me.persons_count,
  }
}

export function prefillProfile(profile: MeResponse | null | undefined): MeResponse | null {
  if (!profile || isSharedWalletProfile(profile)) return null
  return profile
}

// Splits a full name for the two-input form: an odd word count puts the extra
// word on the given-name side (2+2 is most common, 1+2 and 2+1 also occur).
export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const words = fullName.trim().split(/\s+/).filter(Boolean)
  const givenCount = Math.ceil(words.length / 2)
  return {
    firstName: words.slice(0, givenCount).join(' '),
    lastName: words.slice(givenCount).join(' '),
  }
}

// /me returns only the last 4 characters of the document. A full number the
// user typed on an earlier sale is reused only when it belongs to the same
// name and ends in those 4 characters.
export function savedDocumentFor(
  profile: MeResponse | null,
  saved: { full_name: string; cedula: string; lastUsedAt: number }[]
): string | null {
  const last4 = profile?.cedula_last_4
  const name = profile?.full_name?.trim().toLowerCase()
  if (!last4 || !name) return null
  const match = [...saved]
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .find((p) => p.full_name.trim().toLowerCase() === name && p.cedula.endsWith(last4))
  return match?.cedula ?? null
}
