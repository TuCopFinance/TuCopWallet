import { render } from '@testing-library/react-native'
import * as React from 'react'
import { Text } from 'react-native'
import DepositPausedNotice, { useDepositPause } from 'src/bridgeramp/DepositPausedNotice'
import { ClientLimitsContext } from 'src/bridgeramp/limits'
import { ClientLimitsHalf } from 'src/tucopramp/clientLimits'

jest.mock('src/utils/time', () => ({
  formatFeedTime: jest.fn((ms: number) => `local:${new Date(ms).toISOString()}`),
}))

function half(pausedUntil: string | null): ClientLimitsHalf {
  return {
    level: 2,
    level_name: 'basico',
    manual: false,
    blocked: false,
    next_level: null,
    services: {
      deposit: {
        currency: 'USDC',
        available: true,
        min_per_operation: '10',
        max_per_operation: '500',
        day: null,
        month: null,
        open_operations: null,
        limit_kind: 'soft',
        paused_until: pausedUntil,
      },
    },
  }
}

function Probe({ status }: { status?: string }) {
  const pause = useDepositPause(status ? { status } : null)
  return pause.paused ? (
    <DepositPausedNotice pause={pause} testID="paused" />
  ) : (
    <Text testID="account">account</Text>
  )
}

function renderWith(limits: ClientLimitsHalf | null, status?: string) {
  return render(
    <ClientLimitsContext.Provider value={limits}>
      <Probe status={status} />
    </ClientLimitsContext.Provider>
  )
}

describe('DepositPausedNotice', () => {
  it('hides the account and gives the date while the deposit service is paused', () => {
    const { getByTestId, queryByTestId } = renderWith(half('2026-12-12T05:00:00.000Z'), 'active')
    expect(queryByTestId('account')).toBeNull()
    expect(getByTestId('paused')).toHaveTextContent(/bridgeramp\.deposit\.pausedUntil/)
    expect(getByTestId('paused')).toHaveTextContent(/local:2026-12-12T05:00:00\.000Z/)
  })

  it('shows the account when nothing is paused', () => {
    expect(renderWith(half(null), 'active').getByTestId('account')).toBeTruthy()
    expect(renderWith(null).getByTestId('account')).toBeTruthy()
  })

  it('hides a deactivated account without saying it was deactivated', () => {
    const { getByTestId } = renderWith(half(null), 'deactivated')
    const notice = getByTestId('paused')
    expect(notice).toHaveTextContent(/bridgeramp\.deposit\.paused/)
    expect(notice).not.toHaveTextContent(/deactivat/i)
  })

  it('ignores a paused_until that is not a date', () => {
    expect(renderWith(half('soon'), 'active').getByTestId('account')).toBeTruthy()
  })
})
