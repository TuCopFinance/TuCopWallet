import { StatsigFeatureGates } from 'src/statsig/types'

// Off switches for services that were always on before their gate existed. They stay on
// until Statsig says otherwise: no client, no values yet, or a gate it does not know.
export const ON_BY_DEFAULT_GATES: ReadonlySet<StatsigFeatureGates> = new Set([
  StatsigFeatureGates.SHOW_SWAP,
  StatsigFeatureGates.SHOW_GOLD,
  StatsigFeatureGates.SHOW_DOLLAR_FUNDS,
  StatsigFeatureGates.SHOW_SUBSIDY,
  StatsigFeatureGates.SHOW_WALLET_CONNECT,
])

// A gate split out of another one follows it until Statsig has a value of its own.
export const GATE_FALLBACKS: Partial<Record<StatsigFeatureGates, StatsigFeatureGates>> = {
  [StatsigFeatureGates.SHOW_BREB_PAYMENTS]: StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
}
