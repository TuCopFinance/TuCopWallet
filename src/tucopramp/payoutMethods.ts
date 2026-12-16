import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'

// Whether a P2P withdrawal can be paid out to a Bre-B key. Off by default:
// TuCOP Ramp has payout to a Bre-B key paused (the server answers
// 503 service_paused for it), so the wallet offers a bank account only. The
// gate brings the option back without a release once TuCOP turns it on again.
// Orders already created with a Bre-B key are still shown as they are.
export function isBreBKeyPayoutEnabled(): boolean {
  return getFeatureGate(StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP_BREB_KEY)
}
