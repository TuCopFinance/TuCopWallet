import { RampDirection } from 'src/fiatExchanges/rampProviders'
import { StatsigFeatureGates } from 'src/statsig/types'

// The USDC ramp is listed apart from RAMP_PROVIDERS: it moves dollars, not
// pesos, so it is not one more way to do the same COPm operation.
export const USDC_RAMP_GATES: Record<RampDirection, StatsigFeatureGates> = {
  offramp: StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP,
  onramp: StatsigFeatureGates.SHOW_USDCRAMP_ONRAMP,
}
