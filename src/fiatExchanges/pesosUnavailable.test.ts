import { pesosUnavailableText } from 'src/fiatExchanges/pesosUnavailable'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'

jest.mock('src/statsig')

const t = ((key: string) => key) as any

function gates(on: StatsigFeatureGates[]) {
  jest.mocked(getFeatureGate).mockImplementation((gate) => on.includes(gate))
}

describe('pesosUnavailableText', () => {
  it('says only that Pesos are not available when Dolares and P2P TuCOP are off', () => {
    gates([])
    expect(pesosUnavailableText(t, 'offramp', { p2p: true })).toBe('pesosUnavailable.plain')
    expect(pesosUnavailableText(t, 'onramp', { p2p: true, service: true })).toBe(
      'pesosUnavailable.service'
    )
  })

  it('points to Dolares only when its switch for that direction is on', () => {
    gates([StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP])
    expect(pesosUnavailableText(t, 'offramp')).toBe(
      'pesosUnavailable.plain pesosUnavailable.tryDollars'
    )
    expect(pesosUnavailableText(t, 'onramp')).toBe('pesosUnavailable.plain')
    gates([StatsigFeatureGates.SHOW_USDCRAMP_ONRAMP])
    expect(pesosUnavailableText(t, 'onramp')).toBe(
      'pesosUnavailable.plain pesosUnavailable.receiveDollars'
    )
  })

  it('names P2P TuCOP only when asked and its switch is on', () => {
    gates([StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP])
    expect(pesosUnavailableText(t, 'offramp')).toBe('pesosUnavailable.plain')
    expect(pesosUnavailableText(t, 'offramp', { p2p: true })).toBe(
      'pesosUnavailable.plain pesosUnavailable.orP2p'
    )
    expect(pesosUnavailableText(t, 'onramp', { p2p: true })).toBe('pesosUnavailable.plain')
  })

  it('names both when both switches are on', () => {
    gates([StatsigFeatureGates.SHOW_USDCRAMP_OFFRAMP, StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP])
    expect(pesosUnavailableText(t, 'offramp', { service: true, p2p: true })).toBe(
      'pesosUnavailable.service pesosUnavailable.tryDollars pesosUnavailable.orP2p'
    )
  })
})
