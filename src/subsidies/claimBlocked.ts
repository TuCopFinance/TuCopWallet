import type { SubsidyClaimErrorCode } from 'src/subsidies/ReFiColombiaSubsidiesContract'

// The contract's own rules (weekly cooldown, beneficiary list), not failures: kept out of
// Sentry and out of the claim error rate.
export const isClaimBlocked = (
  code: SubsidyClaimErrorCode
): code is 'already_claimed_this_week' | 'not_beneficiary' =>
  code === 'already_claimed_this_week' || code === 'not_beneficiary'
