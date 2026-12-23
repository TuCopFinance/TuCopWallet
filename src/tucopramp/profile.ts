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
