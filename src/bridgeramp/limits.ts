import BigNumber from 'bignumber.js'
import { createContext, useContext } from 'react'
import { getDynamicConfigParams } from 'src/statsig'
import { DynamicConfigs } from 'src/statsig/constants'
import { StatsigDynamicConfigs } from 'src/statsig/types'
import { ClientLimitsHalf } from 'src/tucopramp/clientLimits'

// Dollar services of TuCOP Ramp with a per-operation range.
export type UsdcService = 'withdraw' | 'deposit' | 'pay'

export interface UsdcRange {
  min: number
  max: number
}

// Last-resort per-operation range of our integrator tier, used only when the
// remote config is missing or invalid. The live values come from the
// ramp_usdc_limits dynamic config so a new tier needs no store release.
const FALLBACK_RANGES: Record<UsdcService, UsdcRange> = {
  withdraw: { min: 50, max: 2_000 },
  deposit: { min: 50, max: 2_000 },
  pay: { min: 15, max: 500 },
}

function validRange(min: unknown, max: unknown): UsdcRange | null {
  if (typeof min !== 'number' || typeof max !== 'number') return null
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) return null
  return { min, max }
}

export function usdcTierRange(service: UsdcService): UsdcRange {
  const params = getDynamicConfigParams(DynamicConfigs[StatsigDynamicConfigs.RAMP_USDC_LIMITS]) as
    | Partial<Record<string, number>>
    | undefined
  return (
    validRange(params?.[`${service}Min`], params?.[`${service}Max`]) ?? FALLBACK_RANGES[service]
  )
}

// Narrows the tier range to the person's own level, when the backend sent it
// for this service in dollars. A level that does not offer the service keeps
// the tier range: the server answers with the level error and its copy.
export function applyClientLimits(
  range: UsdcRange,
  limits: ClientLimitsHalf | null | undefined,
  service: UsdcService
): UsdcRange {
  const own = limits?.services?.[service]
  if (!own || !own.available || own.currency !== 'USDC') return range
  const ownMin = new BigNumber(own.min_per_operation ?? NaN)
  const ownMax = new BigNumber(own.max_per_operation ?? NaN)
  return {
    min: ownMin.isFinite() ? Math.max(range.min, ownMin.toNumber()) : range.min,
    // A level max of 0 or less is not a usable range; the server's level
    // error covers that case.
    max: ownMax.isFinite() && ownMax.gt(0) ? Math.min(range.max, ownMax.toNumber()) : range.max,
  }
}

export function usdcInRange(usdc: BigNumber.Value, range: UsdcRange): boolean {
  const amount = new BigNumber(usdc)
  return amount.isFinite() && amount.gte(range.min) && amount.lte(range.max)
}

// The person's dollar levels, provided by the screen that fetched them so
// nested steps do not fetch (and sign) again.
export const ClientLimitsContext = createContext<ClientLimitsHalf | null>(null)

export function useUsdcRange(service: UsdcService): UsdcRange {
  const limits = useContext(ClientLimitsContext)
  return applyClientLimits(usdcTierRange(service), limits, service)
}
