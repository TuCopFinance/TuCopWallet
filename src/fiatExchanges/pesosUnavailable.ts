import type { TFunction } from 'i18next'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { USDC_RAMP_GATES } from 'src/usdcramp/gates'

const P2P_GATES = {
  onramp: StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP,
  offramp: StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
} as const

export interface PesosUnavailableOptions {
  // Name the service, for screens that also show P2P TuCOP.
  service?: boolean
  // Mention P2P TuCOP when its switch is on. Off where P2P is already on screen.
  p2p?: boolean
}

// What to say when Rampa Externa cannot do Pesos right now (no quote, or the
// only route that could price it is closed). Points only to services whose
// switch is on: Dolares for this direction, then P2P TuCOP.
export function pesosUnavailableText(
  t: TFunction,
  direction: 'onramp' | 'offramp',
  { service = false, p2p = false }: PesosUnavailableOptions = {}
): string {
  const parts = [t(service ? 'pesosUnavailable.service' : 'pesosUnavailable.plain')]
  if (getFeatureGate(USDC_RAMP_GATES[direction])) {
    parts.push(
      t(direction === 'onramp' ? 'pesosUnavailable.receiveDollars' : 'pesosUnavailable.tryDollars')
    )
  }
  if (p2p && getFeatureGate(P2P_GATES[direction])) parts.push(t('pesosUnavailable.orP2p'))
  return parts.join(' ')
}
