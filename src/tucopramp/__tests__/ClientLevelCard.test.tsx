import { render } from '@testing-library/react-native'
import * as React from 'react'
import ClientLevelCard from 'src/tucopramp/ClientLevelCard'
import { ClientLimitsHalf } from 'src/tucopramp/clientLimits'

const HALF: ClientLimitsHalf = {
  level: 1,
  level_name: 'nuevo',
  manual: false,
  blocked: false,
  next_level: {
    level: 2,
    name: 'confiable',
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
      /clientLimits\.nextLevel\.missing, .*confiable/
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
