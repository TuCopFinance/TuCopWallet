import { act, fireEvent, render, within } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import NeeruManagePositionScreen from 'src/earn/neeru/NeeruManagePositionScreen'
import { fetchPositionsStart, initialState as initialNeeruState } from 'src/earn/neeru/slice'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { NetworkId } from 'src/transactions/types'
import { createMockStore } from 'test/utils'
import { mockEarnPositions, mockTokenBalances } from 'test/values'

jest.mock('src/statsig')
jest.mock('src/navigator/NavigationService', () => ({
  navigate: jest.fn(),
  navigateBack: jest.fn(),
}))

const NOW_SECONDS = Math.floor(Date.now() / 1000)

const pool = {
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  networkId: NetworkId['celo-mainnet'],
}

const catalogue = {
  categories: [
    { id: 0, secs: '0', monthlyRatePercentage: 0.76, annualEffectivePercentage: 9.52 },
    {
      id: 1,
      secs: '7776000',
      monthlyRatePercentage: 1,
      annualEffectivePercentage: 12.68,
      freeWindowSecs: 604800,
    },
  ],
}

const position = (overrides: Partial<NeeruIndividualPosition> = {}): NeeruIndividualPosition => ({
  positionId: 'pos-1',
  category: 1,
  categoryLabel: '90 dias',
  amount: '10000',
  accruedInterest: '82.5',
  rateValue: '1',
  monthlyRatePercentage: 1.0,
  startTs: NOW_SECONDS - 5 * 86400,
  endTs: NOW_SECONDS + 10 * 86400,
  depositBlock: 0,
  depositTxHash: '0x' + 'a'.repeat(64),
  renewedFromPositionId: null,
  currentPayoutIfClosed: {
    amount: '10000',
    interest: '82.5',
    penaltyBps: 2000,
    interestAfterPenalty: '66',
    total: '10066',
    isEarly: true,
  },
  ...overrides,
})

function renderScreen(
  p: NeeruIndividualPosition,
  positions: NeeruIndividualPosition[] = [],
  closedPositionIds: string[] = [],
  lastSyncedAt: string | null = null
) {
  const store = createMockStore({
    tokens: { tokenBalances: mockTokenBalances },
    neeru: { ...initialNeeruState, positions, closedPositionIds, lastSyncedAt },
    neeruConfig: { catalogue },
  } as any)
  return render(
    <Provider store={store}>
      <NeeruManagePositionScreen
        route={{ params: { position: p, pool } } as any}
        navigation={{} as any}
      />
    </Provider>
  )
}

function openRow(getByTestId: (id: string) => any, id: string) {
  fireEvent.press(getByTestId(`NeeruManagePosition/${id}/Toggle`))
  return getByTestId(`NeeruManagePosition/${id}/Body`)
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getFeatureGate).mockReturnValue(true)
})

describe('NeeruManagePositionScreen', () => {
  it('drops the figure when the own window is not whole days', () => {
    const p = position({ freeUntilTs: NOW_SECONDS + 10 * 86400 + 3600 })
    const { getByTestId } = renderScreen(p)
    expect(openRow(getByTestId, 'Renewal')).toHaveTextContent(/earnFlow\.rules\.freeWindowNoDays/)
  })

  it('offers a plain withdraw, never COP$0, when the payout total is missing', () => {
    const p = position({
      endTs: NOW_SECONDS - 86400,
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, isEarly: false, total: null },
    })
    const { getByTestId } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/Withdraw')).toHaveTextContent(
      'earnFlow.holding.withdraw'
    )
  })

  it('shows -- for the value and the interest when the earned interest is unknown', () => {
    const { getByTestId } = renderScreen(position({ accruedInterest: null }))
    expect(getByTestId('NeeruManagePosition/HaveHere')).toHaveTextContent('--')
    expect(getByTestId('NeeruManagePosition/Earned')).toHaveTextContent(/^--$/)
  })

  it('draws a long window as one segment', () => {
    const p = position({ freeUntilTs: NOW_SECONDS + 40 * 86400 })
    const { getByTestId, queryByTestId } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/Bar/window')).toBeTruthy()
    expect(queryByTestId('NeeruManagePosition/Bar/squares')).toBeNull()
  })

  it('uses the own free window of the position in the running note', () => {
    const p = position({ freeUntilTs: NOW_SECONDS + 13 * 86400 })
    const { getByTestId } = renderScreen(p)
    expect(openRow(getByTestId, 'Renewal')).toHaveTextContent(
      /earnFlow\.rules\.freeWindow, \{"days":3\}/
    )
  })

  it('shows a running fixed term with invest more first and early withdraw', () => {
    const p = position()
    const { getByTestId, getByText, queryByTestId } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/HaveHere')).toHaveTextContent('COP$10.082')
    expect(getByTestId('NeeruManagePosition/Phase/running')).toBeTruthy()
    expect(getByTestId('NeeruManagePosition/Headline')).toHaveTextContent(
      /earnFlow\.plazo\.daysLeft, \{"count":10\}/
    )
    expect(getByTestId('NeeruManagePosition/DateLine')).toHaveTextContent(
      'earnFlow.intro.byProvider, {"provider":"Neeru Finance"}'
    )
    expect(openRow(getByTestId, 'Penalty')).toHaveTextContent(
      /earnFlow\.plazo\.penaltyToday, \{"penalty":"COP\$\d+","percentage":"20"\}.*earnFlow\.plazo\.freeFromDate/
    )
    const renewal = openRow(getByTestId, 'Renewal')
    expect(renewal).toHaveTextContent(/earnFlow\.rules\.freeWindow, \{"days":7\}/)
    expect(renewal).toHaveTextContent(/earnFlow\.rules\.noInterestInWindow/)
    expect(renewal).toHaveTextContent(/earnFlow\.intro\.renewalRenews/)
    expect(openRow(getByTestId, 'Conditions')).toHaveTextContent(/earnFlow\.intro\.conditionsWhole/)
    expect(getByTestId('NeeruManagePosition/Links')).toBeTruthy()
    expect(getByTestId('NeeruManagePosition/Bar/squares').children).toHaveLength(7)
    expect(getByTestId('NeeruManagePosition/CardRate')).toBeTruthy()
    expect(queryByTestId('NeeruManagePosition/Renewed')).toBeNull()
    expect(getByText('earnFlow.holding.withdrawEarly')).toBeTruthy()
    fireEvent.press(getByTestId('NeeruManagePosition/InvestMore'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
      pool,
      mode: 'deposit',
      step: { current: 1, total: 2 },
    })
    fireEvent.press(getByTestId('NeeruManagePosition/Withdraw'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruWithdrawReview, { position: p, pool })
  })

  it('with the gate off a running term keeps withdraw and drops invest more', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const p = position()
    const { getByTestId, queryByTestId } = renderScreen(p)
    expect(queryByTestId('NeeruManagePosition/InvestMore')).toBeNull()
    fireEvent.press(getByTestId('NeeruManagePosition/Withdraw'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruWithdrawReview, { position: p, pool })
  })

  it('without backend status, a matured term is in its free window', () => {
    const p = position({
      endTs: NOW_SECONDS - 86400,
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, isEarly: false },
    })
    const { getByTestId, queryByTestId } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/Phase/free')).toBeTruthy()
    expect(queryByTestId('NeeruManagePosition/Penalty')).toBeNull()
    expect(openRow(getByTestId, 'Renewal')).toHaveTextContent(/earnFlow\.plazo\.renewsBefore/)
    expect(getByTestId('NeeruManagePosition/Headline')).toHaveTextContent(
      /earnFlow\.plazo\.renewsIn, \{"count":6\}/
    )
    expect(queryByTestId('NeeruManagePosition/CardRate')).toBeNull()
    expect(getByTestId('NeeruManagePosition/Withdraw')).toHaveTextContent(
      /earnFlow\.review\.ctaWithdraw, \{"amount":"COP\$10\.066"\}/
    )
    expect(getByTestId('NeeruManagePosition/InvestMore')).toBeTruthy()
  })

  it('on the last free day offers to let it renew', () => {
    const p = position({
      status: 'claimable',
      endTs: NOW_SECONDS - 6 * 86400,
      freeUntilTs: NOW_SECONDS + 3600,
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, isEarly: false },
    })
    const { getByTestId, queryByTestId } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/Headline')).toHaveTextContent(
      /earnFlow\.plazo\.renewsToday/
    )
    expect(queryByTestId('NeeruManagePosition/InvestMore')).toBeNull()
    fireEvent.press(getByTestId('NeeruManagePosition/LetRenew'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('backend pending status shows the renewal in progress with withdraw first', () => {
    const p = position({
      status: 'pending',
      endTs: NOW_SECONDS - 8 * 86400,
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, isEarly: false },
    })
    const { getByTestId } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/Phase/renewing')).toBeTruthy()
    expect(getByTestId('NeeruManagePosition/Headline')).toHaveTextContent(
      /earnFlow\.plazo\.renewing/
    )
    expect(openRow(getByTestId, 'Renewal')).toHaveTextContent(/earnFlow\.plazo\.renewingSub/)
    expect(getByTestId('NeeruManagePosition/Withdraw')).toHaveTextContent(
      /earnFlow\.review\.ctaWithdraw/
    )
  })

  it('a renewed term shows the pill and what it had before', () => {
    const p = position({
      status: 'active',
      renewedFromPositionId: 'pos-0',
      previousAmount: '9000',
      renewalInterestAdded: '450',
    })
    const { getByTestId, queryByTestId } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/Renewed')).toBeTruthy()
    expect(openRow(getByTestId, 'Renewal')).toHaveTextContent(
      /earnFlow\.plazo\.renewedLine, \{"previous":"COP\$9\.000","earned":"COP\$450"/
    )
    expect(getByTestId('NeeruManagePosition/Invested')).toHaveTextContent(
      'earnFlow.holding.renewedHad, {"amount":"COP$10.000"}'
    )
    expect(getByTestId('NeeruManagePosition/Earned')).toHaveTextContent(
      'earnFlow.plazo.earnedThisTerm, {"amount":"COP$83"}'
    )
    expect(queryByTestId('NeeruManagePosition/Capitalized')).toBeNull()
  })

  it('shows the original amount and all the capitalized interest of a renewal chain', () => {
    const { getByTestId } = renderScreen(
      position({
        renewedFromPositionId: 'pos-0',
        previousAmount: '9000',
        renewalInterestAdded: '450',
        originalAmount: '8000',
        capitalizedInterestTotal: '2000',
        renewalCount: 3,
      })
    )
    expect(getByTestId('NeeruManagePosition/Invested')).toHaveTextContent(
      'earnFlow.holding.investedAmount, {"amount":"COP$8.000"}'
    )
    expect(getByTestId('NeeruManagePosition/Earned')).toHaveTextContent(
      'earnFlow.plazo.earned, {"amount":"COP$2.083"}'
    )
    expect(getByTestId('NeeruManagePosition/Capitalized')).toHaveTextContent(
      'earnFlow.plazo.capitalizedPrior, {"amount":"COP$2.000"}'
    )
    expect(openRow(getByTestId, 'Penalty')).toHaveTextContent(
      /earnFlow\.plazo\.penaltyTodayThisTerm, .*"percentage":"20"/
    )
  })

  it('no renewed pill without the previous amount', () => {
    const { queryByTestId } = renderScreen(position({ renewedFromPositionId: 'pos-0' }))
    expect(queryByTestId('NeeruManagePosition/Renewed')).toBeNull()
  })

  it('shows a Flexible position as available any time', () => {
    const { getByTestId, queryByTestId } = renderScreen(position({ category: 0 }))
    expect(getByTestId('NeeruManagePosition/Available')).toBeTruthy()
    expect(getByTestId('NeeruManagePosition/Rate/value')).toHaveTextContent(
      'earnFlow.review.rateEa, {"rate":"9,52"}'
    )
    expect(queryByTestId('NeeruManagePosition/Bar')).toBeNull()
    expect(queryByTestId('NeeruManagePosition/Penalty')).toBeNull()
    expect(queryByTestId('NeeruManagePosition/Renewal')).toBeNull()
    expect(getByTestId('NeeruManagePosition/Conditions')).toBeTruthy()
  })

  it('shows what an early withdraw today pays, and nothing when the backend has no figure', () => {
    const early = { ...position().currentPayoutIfClosed, isEarly: true }
    const { getByTestId, queryByTestId, unmount } = renderScreen(
      position({ currentPayoutIfClosed: early })
    )
    expect(getByTestId('NeeruManagePosition/IfWithdrawToday')).toHaveTextContent(
      'earnFlow.plazo.ifWithdrawToday, {"amount":"COP$10.066"}'
    )
    expect(queryByTestId('NeeruManagePosition/Capitalized')).toBeNull()
    unmount()
    const missing = renderScreen(
      position({
        currentPayoutIfClosed: {
          ...early,
          interestAfterPenalty: null as any,
          total: null as any,
        },
      })
    )
    expect(missing.queryByTestId('NeeruManagePosition/IfWithdrawToday')).toBeNull()
    const penaltyBody = openRow(missing.getByTestId, 'Penalty')
    expect(within(penaltyBody).queryByText(/penaltyToday/)).toBeNull()
    expect(penaltyBody).toHaveTextContent(/earnFlow\.plazo\.penaltyPartToday/)
  })

  it('leaves the percentage out when the penalty rate is missing', () => {
    const p = position({
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, penaltyBps: NaN },
    })
    const { getByTestId } = renderScreen(p)
    const body = openRow(getByTestId, 'Penalty')
    expect(body).toHaveTextContent(/earnFlow\.plazo\.penaltyTodayNoPct/)
    expect(body).not.toHaveTextContent(/percentage/)
  })

  it('fetches the positions once when the clock passes the end of a running term', async () => {
    jest.useFakeTimers()
    try {
      const now = Math.floor(Date.now() / 1000)
      const p = position({ status: 'active', endTs: now + 30 })
      const store = createMockStore({
        tokens: { tokenBalances: mockTokenBalances },
        neeru: { ...initialNeeruState, positions: [] },
        neeruConfig: { catalogue },
      } as any)
      render(
        <Provider store={store}>
          <NeeruManagePositionScreen
            route={{ params: { position: p, pool } } as any}
            navigation={{} as any}
          />
        </Provider>
      )
      const fetches = () =>
        store.getActions().filter((a) => a.type === fetchPositionsStart.type).length
      expect(fetches()).toBe(0)
      await act(async () => {
        jest.advanceTimersByTime(60_000)
      })
      expect(fetches()).toBe(1)
      await act(async () => {
        jest.advanceTimersByTime(60_000)
      })
      expect(fetches()).toBe(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('uses the latest fetched values for the position', () => {
    const fresh = position({ accruedInterest: '100' })
    const { getByTestId } = renderScreen(position(), [fresh])
    expect(getByTestId('NeeruManagePosition/Earned')).toHaveTextContent(/COP\$100/)
  })
})

describe('NeeruManagePositionScreen on a position already closed', () => {
  it('shows it is already withdrawn and offers no withdraw', () => {
    const { getByTestId, queryByTestId } = renderScreen(position(), [], ['pos-1'])
    expect(getByTestId('NeeruManagePosition/AlreadyClosed')).toBeTruthy()
    expect(queryByTestId('NeeruManagePosition/Withdraw')).toBeNull()
    expect(queryByTestId('NeeruManagePosition/InvestMore')).toBeNull()
    fireEvent.press(getByTestId('NeeruManagePosition/Back'))
    expect(navigateBack).toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('says the list is updating but keeps withdraw open', () => {
    const { getByTestId } = renderScreen(position(), [], [], '2000-01-01T00:00:00.000Z')
    expect(getByTestId('NeeruManagePosition/ListBehind')).toBeTruthy()
    expect(getByTestId('NeeruManagePosition/Withdraw')).toBeTruthy()
  })

  it('shows no updating note on a fresh list', () => {
    const { queryByTestId } = renderScreen(position(), [], [], new Date().toISOString())
    expect(queryByTestId('NeeruManagePosition/ListBehind')).toBeNull()
  })

  it('asks for a fresh list when it is far behind, and again each minute', async () => {
    jest.useFakeTimers()
    const store = createMockStore({
      tokens: { tokenBalances: mockTokenBalances },
      neeru: { ...initialNeeruState, lastSyncedAt: '2000-01-01T00:00:00.000Z' },
      neeruConfig: { catalogue },
    } as any)
    render(
      <Provider store={store}>
        <NeeruManagePositionScreen
          route={{ params: { position: position(), pool } } as any}
          navigation={{} as any}
        />
      </Provider>
    )
    const asks = () =>
      store.getActions().filter((a: any) => a.type === fetchPositionsStart.type).length
    expect(asks()).toBe(1)
    await act(async () => {
      jest.advanceTimersByTime(60_000)
    })
    expect(asks()).toBe(2)
    jest.useRealTimers()
  })

  it('still offers withdraw for a position not known to be closed', () => {
    const { getByTestId, queryByTestId } = renderScreen(position(), [], ['other'])
    expect(getByTestId('NeeruManagePosition/Withdraw')).toBeTruthy()
    expect(queryByTestId('NeeruManagePosition/AlreadyClosed')).toBeNull()
  })
})
