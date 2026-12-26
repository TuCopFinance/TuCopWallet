import { render } from '@testing-library/react-native'
import * as React from 'react'
import ClientLevelCard from 'src/tucopramp/ClientLevelCard'
import { ClientLimitsHalf } from 'src/tucopramp/clientLimits'

jest.mock('src/utils/time', () => ({
  formatFeedTime: jest.fn((ms: number) => `local:${new Date(ms).toISOString()}`),
}))

const HALF: ClientLimitsHalf = {
  level: 1,
  level_name: 'nuevo',
  manual: false,
  blocked: false,
  next_level: {
    level: 2,
    name: 'basico',
    missing: { completed_operations: 5, days: 0, incident_free_days: 0 },
    verified_shortcut: false,
  },
  services: {
    withdraw: {
      currency: 'USDC',
      available: true,
      min_per_operation: '50',
      max_per_operation: '500',
      day: { limit: '1000', used: '200', remaining: '800' },
      month: { limit: '3000', used: '200', remaining: '2800' },
      open_operations: { limit: 1, current: 0 },
    },
    pay: {
      currency: 'USDC',
      available: false,
      min_per_operation: null,
      max_per_operation: null,
      day: null,
      month: null,
      open_operations: null,
    },
  },
}

describe('ClientLevelCard', () => {
  it('renders nothing without limits (flag off, half missing or fetch failed)', () => {
    const { queryByTestId } = render(<ClientLevelCard limits={null} services={['withdraw']} />)
    expect(queryByTestId('client-level-card')).toBeNull()
  })

  it('renders nothing when the half does not list the flow service', () => {
    const { queryByTestId } = render(<ClientLevelCard limits={HALF} services={['deposit']} />)
    expect(queryByTestId('client-level-card')).toBeNull()
  })

  it('shows the level, the per-operation range, what is left and the next level', () => {
    const { getByTestId } = render(<ClientLevelCard limits={HALF} services={['withdraw']} />)
    expect(getByTestId('client-level-card-level')).toHaveTextContent(
      'clientLimits.title, {"level":"clientLimits.levels.nuevo"}'
    )
    const service = getByTestId('client-level-card-withdraw')
    expect(service).toHaveTextContent(/clientLimits\.perOperation/)
    expect(service).toHaveTextContent(/50\.00/)
    expect(service).toHaveTextContent(/500\.00/)
    expect(service).toHaveTextContent(/clientLimits\.remaining/)
    expect(service).toHaveTextContent(/800\.00/)
    expect(service).toHaveTextContent(/2,800\.00/)
    expect(getByTestId('client-level-card-next')).toHaveTextContent(
      /clientLimits\.nextLevel\.missing, .*basico/
    )
  })

  it('says when a service is not available at the level', () => {
    const { getByTestId } = render(<ClientLevelCard limits={HALF} services={['withdraw', 'pay']} />)
    expect(getByTestId('client-level-card-pay')).toHaveTextContent(/clientLimits\.notAvailable/)
    expect(getByTestId('client-level-card-pay')).toHaveTextContent(/clientLimits\.services\.pay/)
  })

  it('shows only the blocked note for a blocked client', () => {
    const { getByTestId, queryByTestId } = render(
      <ClientLevelCard
        limits={{ ...HALF, blocked: true, next_level: null }}
        services={['withdraw']}
      />
    )
    expect(getByTestId('client-level-card-blocked')).toBeTruthy()
    expect(queryByTestId('client-level-card-withdraw')).toBeNull()
    expect(queryByTestId('client-level-card-next')).toBeNull()
  })
})

describe('ClientLevelCard with five levels', () => {
  it('tells an inactive client they dropped a level and keeps their limits', () => {
    const { getByTestId } = render(
      <ClientLevelCard limits={{ ...HALF, inactive: true }} services={['withdraw']} />
    )
    expect(getByTestId('client-level-card-inactive')).toHaveTextContent(/clientLimits\.inactive/)
    expect(getByTestId('client-level-card-withdraw')).toHaveTextContent(/clientLimits\.remaining/)
    expect(getByTestId('client-level-card-next')).toBeTruthy()
  })

  it('shows no inactive note when inactive is false or missing', () => {
    const { queryByTestId, rerender } = render(
      <ClientLevelCard limits={{ ...HALF, inactive: false }} services={['withdraw']} />
    )
    expect(queryByTestId('client-level-card-inactive')).toBeNull()
    rerender(<ClientLevelCard limits={HALF} services={['withdraw']} />)
    expect(queryByTestId('client-level-card-inactive')).toBeNull()
  })

  it('shows only the blocked note for a blocked client that is also inactive', () => {
    const { getByTestId, queryByTestId } = render(
      <ClientLevelCard
        limits={{ ...HALF, inactive: true, blocked: true, next_level: null }}
        services={['withdraw']}
      />
    )
    expect(getByTestId('client-level-card-blocked')).toBeTruthy()
    expect(queryByTestId('client-level-card-inactive')).toBeNull()
  })

  it.each([
    [4, 'frecuente'],
    [5, 'comercio'],
  ])('names level %i (%s) and shows no next level', (level, name) => {
    const { getByTestId, queryByTestId } = render(
      <ClientLevelCard
        limits={{ ...HALF, level, level_name: name, next_level: null }}
        services={['withdraw']}
      />
    )
    expect(getByTestId('client-level-card-level')).toHaveTextContent(
      new RegExp(`clientLimits\\.levels\\.${name}`)
    )
    expect(queryByTestId('client-level-card-next')).toBeNull()
  })

  it('names basico, the level a Direct party starts at', () => {
    const { getByTestId } = render(
      <ClientLevelCard
        limits={{
          ...HALF,
          level: 2,
          level_name: 'basico',
          next_level: {
            level: 3,
            name: 'confiable',
            missing: { completed_operations: 2, days: 0, incident_free_days: 0 },
            verified_shortcut: false,
          },
        }}
        services={['withdraw']}
      />
    )
    expect(getByTestId('client-level-card-level')).toHaveTextContent(/clientLimits\.levels\.basico/)
    expect(getByTestId('client-level-card-next')).toHaveTextContent(/confiable/)
  })

  it('says the wallet starts at Nuevo amounts only when wallet_proven is false', () => {
    const unproven = render(
      <ClientLevelCard
        limits={{ ...HALF, level: 3, level_name: 'confiable', wallet_proven: false }}
        services={['withdraw']}
      />
    )
    expect(unproven.getByTestId('client-level-card-unproven')).toHaveTextContent(
      /clientLimits\.walletUnproven/
    )
    const proven = render(
      <ClientLevelCard
        limits={{ ...HALF, level: 3, level_name: 'confiable', wallet_proven: true }}
        services={['withdraw']}
      />
    )
    expect(proven.queryByTestId('client-level-card-unproven')).toBeNull()
    const missing = render(<ClientLevelCard limits={HALF} services={['withdraw']} />)
    expect(missing.queryByTestId('client-level-card-unproven')).toBeNull()
  })

  it('shows no Nuevo note to a client who is at Nuevo anyway', () => {
    const { queryByTestId } = render(
      <ClientLevelCard limits={{ ...HALF, wallet_proven: false }} services={['withdraw']} />
    )
    expect(queryByTestId('client-level-card-unproven')).toBeNull()
  })

  it('shows the level and amounts exactly as returned, also for an unproven wallet', () => {
    const { getByTestId } = render(
      <ClientLevelCard
        limits={{ ...HALF, level: 3, level_name: 'confiable', wallet_proven: false }}
        services={['withdraw']}
      />
    )
    expect(getByTestId('client-level-card-level')).toHaveTextContent(
      /clientLimits\.levels\.confiable/
    )
    expect(getByTestId('client-level-card-withdraw')).toHaveTextContent(/500\.00/)
  })

  it('shows when a soft service is paused', () => {
    const withdraw = HALF.services.withdraw!
    const { getByTestId, queryByTestId } = render(
      <ClientLevelCard
        limits={{
          ...HALF,
          services: {
            ...HALF.services,
            withdraw: { ...withdraw, limit_kind: 'soft', paused_until: '2026-12-12T05:00:00.000Z' },
          },
        }}
        services={['withdraw']}
      />
    )
    expect(getByTestId('client-level-card-withdraw-paused')).toHaveTextContent(
      /clientLimits\.pausedUntil.*local:2026-12-12T05:00:00\.000Z/
    )
    const notPaused = render(<ClientLevelCard limits={HALF} services={['withdraw']} />)
    expect(notPaused.queryByTestId('client-level-card-withdraw-paused')).toBeNull()
    expect(queryByTestId('client-level-card-unproven')).toBeNull()
  })

  it('shows one short line per service under the service name in compact mode', () => {
    const { getByTestId } = render(
      <ClientLevelCard limits={HALF} services={['withdraw', 'pay']} serviceName="Rampa Externa" />
    )
    expect(getByTestId('client-level-card-level')).toHaveTextContent(
      'clientLimits.titleService, {"service":"Rampa Externa","level":"clientLimits.levels.nuevo"}'
    )
    const withdraw = getByTestId('client-level-card-withdraw')
    expect(withdraw).toHaveTextContent(
      /^clientLimits\.services\.withdraw: clientLimits\.short\.maxAndDay/
    )
    expect(withdraw).toHaveTextContent(/500\.00/)
    expect(withdraw).toHaveTextContent(/800\.00/)
    expect(withdraw).not.toHaveTextContent(/clientLimits\.perOperation/)
    expect(getByTestId('client-level-card-pay')).toHaveTextContent(
      'clientLimits.services.pay: clientLimits.short.notAvailable'
    )
  })
})
