import BigNumber from 'bignumber.js'
import { Destination } from 'src/bridgeramp/api'
import { ClientLimitsHalf, ClientServiceLimits } from 'src/tucopramp/clientLimits'
import { ClientLimitService } from 'src/tucopramp/clientLimitErrors'
import { SavedPayoutProfile } from 'src/tucopramp/slice'
import { Bank } from 'src/tucopramp/types'
import { UsdcRange } from 'src/bridgeramp/limits'

// Retirar v5 (s3-26 to s3-30) collects what the user wants before picking the service: the
// draft travels in the route params until the service's own review screen takes over.
export type WithdrawCurrency = 'pesos' | 'dollars'

export interface WithdrawDraft {
  currency: WithdrawCurrency
  // Token units as a plain decimal string ("150000", "25.5").
  amount: string
  destination?: WithdrawDestinationChoice
}

export interface WithdrawLimitIssue {
  kind: 'min' | 'max'
  value: BigNumber
  service: ClientLimitService
}

// A per-operation range in the currency being withdrawn; null ends are unknown.
export interface WithdrawAmountRange {
  min: BigNumber | null
  max: BigNumber | null
}

interface ServiceCandidate {
  service: ClientLimitService
  range: WithdrawAmountRange
}

// Rampa Externa's range in dollars, as the service itself enforces it, plus the price used
// to show it in Pesos on step 1.
export interface DirectRangeInput {
  usd: UsdcRange
  // Null when the price is unknown: the range then is not shown in Pesos.
  copPerUsd: BigNumber | null
}

// The swap delivers a little less than the Pesos are worth, so the Pesos bounds keep a small
// margin inside the dollar range and round to the thousand: step 1 must not let through an
// amount the service refuses later.
const PESOS_RANGE_MARGIN = 0.02
const PESOS_ROUNDING = 1000

export function directPesosRange(usd: UsdcRange, copPerUsd: BigNumber): WithdrawAmountRange {
  const min = new BigNumber(usd.min)
    .times(copPerUsd)
    .times(1 + PESOS_RANGE_MARGIN)
    .dividedBy(PESOS_ROUNDING)
    .integerValue(BigNumber.ROUND_CEIL)
    .times(PESOS_ROUNDING)
  const max = new BigNumber(usd.max)
    .times(copPerUsd)
    .times(1 - PESOS_RANGE_MARGIN)
    .dividedBy(PESOS_ROUNDING)
    .integerValue(BigNumber.ROUND_FLOOR)
    .times(PESOS_ROUNDING)
  return { min, max }
}

function limitsRange(limits: ClientServiceLimits): WithdrawAmountRange {
  return {
    min: limits.min_per_operation === null ? null : new BigNumber(limits.min_per_operation),
    max: limits.max_per_operation === null ? null : new BigNumber(limits.max_per_operation),
  }
}

function candidates(
  currency: WithdrawCurrency,
  p2p: ClientLimitsHalf | null,
  direct: ClientLimitsHalf | null,
  directRange?: DirectRangeInput | null
): ServiceCandidate[] {
  const wanted = currency === 'pesos' ? 'COP' : 'USDC'
  const list: ServiceCandidate[] = []
  const p2pOfframp = p2p?.services.p2p_offramp
  if (p2pOfframp && p2pOfframp.available && p2pOfframp.currency === wanted) {
    list.push({ service: 'p2p_offramp', range: limitsRange(p2pOfframp) })
  }
  const withdraw = direct?.services.withdraw
  if (directRange !== undefined) {
    // The caller knows the direct service's own range (tier plus level, in dollars); null
    // means the service cannot take this withdrawal now (closed, hidden).
    if (directRange && withdraw?.available !== false) {
      if (currency === 'dollars') {
        list.push({
          service: 'withdraw',
          range: {
            min: new BigNumber(directRange.usd.min),
            max: new BigNumber(directRange.usd.max),
          },
        })
      } else if (directRange.copPerUsd) {
        list.push({
          service: 'withdraw',
          range: directPesosRange(directRange.usd, directRange.copPerUsd),
        })
      }
    }
  } else if (withdraw && withdraw.available && withdraw.currency === wanted) {
    list.push({ service: 'withdraw', range: limitsRange(withdraw) })
  }
  return list
}

// The range shown under the amount on step 1: from the lowest minimum to the highest maximum
// of the services that take this currency. Null when no service says.
export function withdrawAmountRange(
  currency: WithdrawCurrency,
  p2p: ClientLimitsHalf | null,
  direct: ClientLimitsHalf | null,
  directRange?: DirectRangeInput | null
): WithdrawAmountRange | null {
  const list = candidates(currency, p2p, direct, directRange)
  if (list.length === 0) return null
  // One service without a bound leaves that end open for the whole range.
  const mins = list.map((c) => c.range.min)
  const maxs = list.map((c) => c.range.max)
  const min = mins.some((m) => m === null) ? null : BigNumber.min(...(mins as BigNumber[]))
  const max = maxs.some((m) => m === null) ? null : BigNumber.max(...(maxs as BigNumber[]))
  return min === null && max === null ? null : { min, max }
}

// s3-26g: the amount is refused here only when it is below the minimum of EVERY service that
// takes this currency (or above the maximum of every one). Services without limits, or in
// another currency, are checked later by the service itself.
export function withdrawLimitIssue(
  amount: BigNumber,
  currency: WithdrawCurrency,
  p2p: ClientLimitsHalf | null,
  direct: ClientLimitsHalf | null,
  directRange?: DirectRangeInput | null
): WithdrawLimitIssue | null {
  if (!amount.isFinite() || amount.lte(0)) return null
  const list = candidates(currency, p2p, direct, directRange)
  if (list.length === 0) return null

  let lowestMin: { value: BigNumber; service: ClientLimitService } | null = null
  let highestMax: { value: BigNumber; service: ClientLimitService } | null = null
  let fitsOne = false
  for (const { service, range } of list) {
    const belowMin = range.min !== null && amount.lt(range.min)
    const aboveMax = range.max !== null && amount.gt(range.max)
    if (!belowMin && !aboveMax) fitsOne = true
    if (range.min !== null && (!lowestMin || range.min.lt(lowestMin.value))) {
      lowestMin = { value: range.min, service }
    }
    if (range.max !== null && (!highestMax || range.max.gt(highestMax.value))) {
      highestMax = { value: range.max, service }
    }
  }
  if (fitsOne) return null
  if (lowestMin && amount.lt(lowestMin.value)) return { kind: 'min', ...lowestMin }
  if (highestMax && amount.gt(highestMax.value)) return { kind: 'max', ...highestMax }
  // Below one service's minimum and above another's maximum: no single value to suggest.
  return null
}

export function outsideRange(amount: BigNumber, range: WithdrawAmountRange): boolean {
  return (
    (range.min !== null && amount.lt(range.min)) || (range.max !== null && amount.gt(range.max))
  )
}

// Rampa Externa's own range for this draft (dollars as is, pesos converted the same way step 1
// shows it). Without a COPm price a pesos amount is left to the service's own check.
export function outsideDirectRange(
  amount: BigNumber,
  currency: WithdrawCurrency,
  directRange: DirectRangeInput
): boolean {
  if (currency === 'dollars') {
    return outsideRange(amount, {
      min: new BigNumber(directRange.usd.min),
      max: new BigNumber(directRange.usd.max),
    })
  }
  if (!directRange.copPerUsd) return false
  return outsideRange(amount, directPesosRange(directRange.usd, directRange.copPerUsd))
}

// ---------- Step 2: where the money arrives ----------

export type WithdrawDestinationChoice =
  // A key already verified by TuCOP Ramp for the user's own party (only its masked form).
  | { kind: 'direct_key'; destinationId: string; keyMasked: string; bankName: string | null }
  // A key used before with TuCOP Ramp P2P, or just typed, not checked with the bank.
  | { kind: 'p2p_key'; key: string; bankName: string | null }
  | {
      kind: 'p2p_account'
      bankCode: string
      bankName: string | null
      accountType: string | null
      accountNumber: string
    }

export interface WithdrawDraftWithDestination extends WithdrawDraft {
  destination: WithdrawDestinationChoice
}

export function destinationChoiceKey(choice: WithdrawDestinationChoice): string {
  switch (choice.kind) {
    case 'direct_key':
      return `direct:${choice.destinationId}`
    case 'p2p_key':
      return `key:${choice.key.trim().toLowerCase()}`
    case 'p2p_account':
      return `account:${choice.bankCode}:${choice.accountNumber}`
  }
}

interface SavedSources {
  directItems: Destination[]
  p2pProfiles: SavedPayoutProfile[]
  banks: Bank[]
}

// s3-27: verified first-party keys first (newest first, as TuCOP Ramp lists them), then the
// P2P payout profiles by last use. Duplicates within each source are dropped; a TuCOP Ramp
// key only comes masked, so it cannot be matched against a P2P key.
export function savedWithdrawDestinations({
  directItems,
  p2pProfiles,
  banks,
}: SavedSources): WithdrawDestinationChoice[] {
  const bankName = (code: string | null) =>
    (code && banks.find((bank) => bank.code === code)?.display_name) || null
  const direct: WithdrawDestinationChoice[] = directItems
    .filter((d) => d.status === 'verified' && d.ownership === 'first_party')
    .map((d) => ({
      kind: 'direct_key',
      destinationId: d.id,
      keyMasked: d.key_masked,
      bankName: d.holder?.bank ?? null,
    }))
  const p2p: WithdrawDestinationChoice[] = [...p2pProfiles]
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .flatMap((profile): WithdrawDestinationChoice[] => {
      if (profile.method === 'bre_b_key' && profile.bre_b_key) {
        return [{ kind: 'p2p_key', key: profile.bre_b_key, bankName: null }]
      }
      if (profile.method === 'bank_account' && profile.bank_code && profile.bank_account_number) {
        return [
          {
            kind: 'p2p_account',
            bankCode: profile.bank_code,
            bankName: bankName(profile.bank_code),
            accountType: profile.bank_account_type,
            accountNumber: profile.bank_account_number,
          },
        ]
      }
      return []
    })
  const seen = new Set<string>()
  return [...direct, ...p2p].filter((choice) => {
    const key = destinationChoiceKey(choice)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// Saved keys are listed masked, like the keys TuCOP Ramp returns: enough to recognise one's
// own key without showing it whole on screen.
export function maskBreBKey(key: string): string {
  const trimmed = key.trim()
  if (trimmed.length <= 4) return `${trimmed.slice(0, 1)}***`
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***${trimmed.slice(-1)}`
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-2)}`
}

// ---------- Step 3: hand-off to the service ----------

export type P2POfframpPayoutPrefill =
  | { method: 'bre_b_key'; breBKey: string }
  | { method: 'bank_account'; bankCode: string; accountType: string | null; accountNumber: string }

// Opens the TuCOP Ramp P2P withdrawal with the amount and payout already chosen.
export interface P2POfframpPrefill {
  amountCop: string
  payout: P2POfframpPayoutPrefill
}

// Opens the TuCOP Ramp withdrawal with the currency, amount and verified key already chosen.
export interface DirectWithdrawPrefill {
  currency: WithdrawCurrency
  amount: string
  // Empty when the key is not verified by Rampa Externa yet: then breBKey, when known, is the
  // key typed in Retirar, verified there with one tap.
  destinationId: string
  breBKey?: string
}

export function p2pPrefill(draft: WithdrawDraftWithDestination): P2POfframpPrefill | null {
  if (draft.currency !== 'pesos') return null
  const destination = draft.destination
  switch (destination.kind) {
    case 'p2p_key':
      return { amountCop: draft.amount, payout: { method: 'bre_b_key', breBKey: destination.key } }
    case 'p2p_account':
      return {
        amountCop: draft.amount,
        payout: {
          method: 'bank_account',
          bankCode: destination.bankCode,
          accountType: destination.accountType,
          accountNumber: destination.accountNumber,
        },
      }
    case 'direct_key':
      // Only the masked key is known: P2P needs the whole key.
      return null
  }
}

export function directPrefill(draft: WithdrawDraftWithDestination): DirectWithdrawPrefill | null {
  if (draft.destination.kind !== 'direct_key') return null
  return {
    currency: draft.currency,
    amount: draft.amount,
    destinationId: draft.destination.destinationId,
  }
}

// Whether the amount is outside the known limits of one service (null limits: unknown).
export function outsideServiceLimits(
  amount: BigNumber,
  currency: WithdrawCurrency,
  limits: ClientServiceLimits | undefined
): boolean {
  if (!limits || !limits.available) return false
  if (limits.currency !== (currency === 'pesos' ? 'COP' : 'USDC')) return false
  const min = limits.min_per_operation
  const max = limits.max_per_operation
  return (min !== null && amount.lt(min)) || (max !== null && amount.gt(max))
}
