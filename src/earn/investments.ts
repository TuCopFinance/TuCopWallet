import BigNumber from 'bignumber.js'
import { TFunction } from 'i18next'
import { NEERU_APP_ID, NEERU_CATEGORY_LABEL_KEYS, NeeruCategoryId } from 'src/earn/neeru/constants'
import { effectiveAnnualPercentFromMonthly } from 'src/earn/neeru/rateConversion'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { getTotalYieldRate } from 'src/earn/utils'
import { EarnPosition, Position } from 'src/positions/types'

// Pesos terms in the order the Invertir lists show them: Flexible first, then
// by length. The catalogue's lock period decides, so a category the backend
// adds later lands in its place; without a lock period it goes last, by id.
export function pesosTermOrder(
  ids: NeeruCategoryId[],
  secsById: (id: NeeruCategoryId) => string | undefined
): NeeruCategoryId[] {
  const secs = (id: NeeruCategoryId) => {
    const raw = secsById(id)
    const value = raw === undefined ? NaN : Number(raw)
    return Number.isFinite(value) && value >= 0 ? value : Infinity
  }
  return [...ids].sort((a, b) => secs(a) - secs(b) || a - b)
}

export const FLEXIBLE_CATEGORY: NeeruCategoryId = 0

export function isPesosTermPool(pool: EarnPosition) {
  return pool.appId === NEERU_APP_ID
}

// A category with no text of its own is named by its days in the catalogue.
export function termLabel(
  t: TFunction,
  categoryId: NeeruCategoryId,
  pool?: EarnPosition,
  lockSecs?: string
) {
  const key = NEERU_CATEGORY_LABEL_KEYS[categoryId]
  if (key) return t(key)
  const secs = lockSecs === undefined ? NaN : Number(lockSecs)
  if (Number.isInteger(secs) && secs > 0 && secs % 86400 === 0) {
    return t('neeruVaults.categories.days', { count: secs / 86400 })
  }
  return pool?.displayProps?.title ?? ''
}

// E.A. of a Pesos term: the backend catalogue when loaded, else derived from
// the pool's monthly rate (same fallback the term detail uses).
export function termRateEa(
  catalogueCategory: { annualEffectivePercentage: number } | null,
  pool: EarnPosition
): number | null {
  if (catalogueCategory) return catalogueCategory.annualEffectivePercentage
  const monthly = getTotalYieldRate(pool).toNumber()
  if (!Number.isFinite(monthly) || monthly <= 0) return null
  return effectiveAnnualPercentFromMonthly(monthly)
}

export function formatRate(rate: number) {
  return new BigNumber(rate).toFormat(2)
}

// What a position is worth today: what was put in plus what it has earned.
// The list, the detail and the totals all use this so they add up. Null when
// the backend could not read the interest: "--" rather than principal only.
export function positionValue(position: NeeruIndividualPosition): BigNumber | null {
  if (position.accruedInterest == null) return null
  return new BigNumber(position.amount || 0).plus(position.accruedInterest || 0)
}

// After a renewal `amount` already holds the interest that was added, so it
// is only what was put in for a position never renewed. With originalAmount the
// interest is everything above it; without it a renewed position can only say
// what it started this term with and this term's interest. The parts always add
// up to positionValue.
export type PositionBreakdown = {
  kind: 'new' | 'original' | 'renewedTerm'
  base: BigNumber
  prior: BigNumber | null
  interest: BigNumber | null
}

export function positionBreakdown(position: NeeruIndividualPosition): PositionBreakdown {
  const amount = new BigNumber(position.amount || 0)
  const accrued =
    position.accruedInterest != null ? new BigNumber(position.accruedInterest || 0) : null
  const original = position.originalAmount != null ? new BigNumber(position.originalAmount) : null
  if (original?.isFinite() && original.gt(0) && original.lte(amount)) {
    const prior = amount.minus(original)
    return {
      kind: 'original',
      base: original,
      prior: prior.gt(0) ? prior : null,
      interest: accrued ? accrued.plus(prior) : null,
    }
  }
  const renewed = !!position.renewedFromPositionId || (position.renewalCount ?? 0) > 0
  return { kind: renewed ? 'renewedTerm' : 'new', base: amount, prior: null, interest: accrued }
}

// The penalty only takes this term's interest, so the texts say so once
// there is interest from an earlier term.
export function hasEarlierTerms(breakdown: PositionBreakdown) {
  return breakdown.kind === 'renewedTerm' || !!breakdown.prior
}

export function sumPositions(positions: NeeruIndividualPosition[]): {
  total: BigNumber | null
  earned: BigNumber | null
} {
  if (positions.some((p) => p.accruedInterest == null)) return { total: null, earned: null }
  return positions.reduce<{ total: BigNumber; earned: BigNumber }>(
    (acc, p) => ({
      total: acc.total.plus(positionValue(p) ?? 0),
      earned: acc.earned.plus(positionBreakdown(p).interest ?? 0),
    }),
    { total: new BigNumber(0), earned: new BigNumber(0) }
  )
}

export function copOrDash(value: BigNumber | null, label: (v: BigNumber) => string) {
  return value && value.isFinite() ? label(value) : '--'
}

// Next fixed-term position to reach its exit date, after now.
export function nextExit(
  positions: NeeruIndividualPosition[],
  nowSeconds: number
): NeeruIndividualPosition | null {
  let next: NeeruIndividualPosition | null = null
  for (const p of positions) {
    if (p.category === FLEXIBLE_CATEGORY || p.endTs <= nowSeconds) continue
    if (!next || p.endTs < next.endTs) next = p
  }
  return next
}

// Invertir always shows pesos as COP$, whatever local currency the phone
// uses, so dollars are converted with the Pesos token's own price instead of
// the local-currency rate.
export function usdToCop(
  usd: BigNumber.Value,
  copm?: { priceUsd: BigNumber | null; lastKnownPriceUsd: BigNumber | null } | null
): BigNumber | null {
  const price = copm?.priceUsd ?? copm?.lastKnownPriceUsd
  if (!price || !price.gt(0)) return null
  return new BigNumber(usd).div(price)
}

// Approximate earnings of `amount` over `days` at an effective annual rate.
// Always shown labelled "aprox."; null when there is no rate.
export function estimateEarnings(
  amount: BigNumber.Value,
  annualPercent: number | null,
  days: number
): BigNumber | null {
  if (annualPercent === null || !Number.isFinite(annualPercent) || annualPercent <= 0) return null
  const factor = Math.pow(1 + annualPercent / 100, days / 365) - 1
  return new BigNumber(amount).times(factor)
}

// Claimable rewards of a pool, in USD: every token of its rewards positions.
export function rewardsUsd(positions: Position[], pool: EarnPosition): BigNumber {
  return positions
    .filter((position) => pool.dataProps.rewardsPositionIds?.includes(position.positionId))
    .flatMap((position) => position.tokens)
    .reduce(
      (sum, token) => sum.plus(new BigNumber(token.balance).times(token.priceUsd ?? 0)),
      new BigNumber(0)
    )
}

export function termDays(secs: string | number | null | undefined): number | null {
  const n = Number(secs)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n / 86400)
}

export function daysUntil(endTs: number, nowSeconds: number) {
  return Math.max(0, Math.ceil((endTs - nowSeconds) / 86400))
}
