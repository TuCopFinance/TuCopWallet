import { act, fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import NeeruWithdrawReviewScreen from 'src/earn/neeru/NeeruWithdrawReviewScreen'
import {
  NEERU_ALREADY_CLOSED_ERROR,
  NEERU_LOW_POOL_ERROR,
  NEERU_OUTCOME_UNKNOWN_ERROR,
} from 'src/earn/neeru/saga'
import {
  closePositionCancel,
  closePositionStart,
  emergencyCloseStart,
  fetchPositionsStart,
  initialState as initialNeeruState,
} from 'src/earn/neeru/slice'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { EarnTabType } from 'src/earn/types'
import { navigate, navigateBack, popToScreen } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { NetworkId } from 'src/transactions/types'
import useBackHandler from 'src/utils/useBackHandler'
import { createMockStore } from 'test/utils'
import { mockEarnPositions, mockTokenBalances } from 'test/values'

jest.mock('src/navigator/NavigationService', () => ({
  navigate: jest.fn(),
  navigateBack: jest.fn(),
  popToScreen: jest.fn(),
  navigateClearingStack: jest.fn(),
}))
jest.mock('src/utils/useBackHandler')

const mockNavigation = { setOptions: jest.fn() }
const pressAndroidBack = () => {
  const calls = jest.mocked(useBackHandler).mock.calls
  return calls[calls.length - 1][0]()
}

let mockFee: { result: unknown; loading: boolean } = {
  result: { type: 'possible' },
  loading: false,
}
jest.mock('src/earn/neeru/useCloseFee', () => ({
  useNeeruCloseFee: jest.fn(() => mockFee),
}))
jest.mock('src/earn/feeLabels', () => ({
  feeLabels: (prepared: { type: string } | null) =>
    prepared?.type === 'possible'
      ? { estimated: 'COP$12', max: 'COP$20', paidInPesos: true }
      : null,
}))

let mockFeeCurrencyBalance = 1
jest.mock('src/tokens/selectors', () => ({
  ...jest.requireActual('src/tokens/selectors'),
  feeCurrenciesSelector: () => [
    {
      tokenId: 'celo-mainnet:native',
      balance: new (jest.requireActual('bignumber.js'))(mockFeeCurrencyBalance),
    },
  ],
}))

const NOW_SECONDS = Math.floor(Date.now() / 1000)

const pool = {
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  networkId: NetworkId['celo-mainnet'],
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
    isEarly: false,
  },
  ...overrides,
})

const storeWith = (neeru: Record<string, unknown> = {}) =>
  createMockStore({
    tokens: { tokenBalances: mockTokenBalances },
    neeru: { ...initialNeeruState, ...neeru },
  } as any)

function renderScreen(
  p: NeeruIndividualPosition,
  neeru: Record<string, unknown> = {},
  amountOnly?: boolean
) {
  const store = storeWith(neeru)
  const element = (s: ReturnType<typeof storeWith>) => (
    <Provider store={s}>
      <NeeruWithdrawReviewScreen
        route={{ params: { position: p, pool, amountOnly } } as any}
        navigation={mockNavigation as any}
      />
    </Provider>
  )
  const tree = render(element(store))
  const rerenderWith = (next: Record<string, unknown>) => {
    const nextStore = storeWith(next)
    tree.rerender(element(nextStore))
    return nextStore
  }
  return { ...tree, store, rerenderWith }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFee = { result: { type: 'possible' }, loading: false }
  mockFeeCurrencyBalance = 1
})

describe('NeeruWithdrawReviewScreen', () => {
  it('reviews a matured withdraw and starts it', () => {
    const { getByText, getByTestId, store } = renderScreen(position())
    expect(getByText('earnFlow.review.titleWithdraw')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/YouGet/value')).toHaveTextContent('COP$10.066')
    expect(getByTestId('NeeruWithdrawReview/Fee/value')).toHaveTextContent(
      'reviewStep.feeApprox, {"amount":"COP$12"}'
    )
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    expect(store.getActions()).toEqual([closePositionStart({ positionId: 'pos-1' })])
  })

  it('shows the early charge and a danger button for an early withdraw', () => {
    const p = position({
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, isEarly: true },
    })
    const { getByText, getByTestId } = renderScreen(p)
    expect(getByText('earnFlow.review.titleWithdrawEarly')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/EarlyCharge/value')).toHaveTextContent('-COP$17')
    expect(getByTestId('NeeruWithdrawReview/EarlyCharge')).toHaveTextContent(
      /earnFlow\.review\.earlyChargeSub, \{"percentage":"20"\}/
    )
    expect(
      getByText(/earnFlow\.review\.withdrawSubProvider, .*"provider":"earnFlow\.intro\.byProvider/)
    ).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/FreeFrom')).toBeTruthy()
    fireEvent.press(getByTestId('NeeruWithdrawReview/NotYet'))
    expect(navigateBack).toHaveBeenCalled()
  })

  it('shows a renewal chain as what was put in plus all the interest', () => {
    const early = { ...position().currentPayoutIfClosed, isEarly: true }
    const chain = renderScreen(
      position({
        renewedFromPositionId: 'pos-0',
        originalAmount: '8000',
        currentPayoutIfClosed: early,
      })
    )
    expect(chain.getByTestId('NeeruWithdrawReview/Invested')).toHaveTextContent(
      /earnFlow\.holding\.invested/
    )
    expect(chain.getByTestId('NeeruWithdrawReview/Invested/value')).toHaveTextContent('COP$8.000')
    expect(chain.getByTestId('NeeruWithdrawReview/Earned/value')).toHaveTextContent('COP$2.083')
    expect(chain.getByTestId('NeeruWithdrawReview/EarlyCharge')).toHaveTextContent(
      /earnFlow\.review\.earlyChargeSubThisTerm/
    )
    expect(chain.getByTestId('NeeruWithdrawReview/YouGet/value')).toHaveTextContent('COP$10.066')
    chain.unmount()
    const term = renderScreen(
      position({ renewedFromPositionId: 'pos-0', currentPayoutIfClosed: early })
    )
    expect(term.getByTestId('NeeruWithdrawReview/Invested')).toHaveTextContent(
      /earnFlow\.review\.renewedHad/
    )
    expect(term.getByTestId('NeeruWithdrawReview/Earned')).toHaveTextContent(
      /earnFlow\.review\.earnedThisTerm/
    )
    expect(term.getByTestId('NeeruWithdrawReview/Earned/value')).toHaveTextContent('COP$83')
  })

  it('a deposit-only withdraw of a renewal chain shows the whole current amount', () => {
    const { getByTestId } = renderScreen(
      position({ renewedFromPositionId: 'pos-0', originalAmount: '8000' }),
      {},
      true
    )
    expect(getByTestId('NeeruWithdrawReview/Invested')).toHaveTextContent(
      /earnFlow\.review\.renewedHad/
    )
    expect(getByTestId('NeeruWithdrawReview/Invested/value')).toHaveTextContent('COP$10.000')
  })

  it('a never renewed position keeps the plain penalty line', () => {
    const early = { ...position().currentPayoutIfClosed, isEarly: true }
    const { getByTestId } = renderScreen(
      position({
        originalAmount: '10000',
        capitalizedInterestTotal: '0',
        currentPayoutIfClosed: early,
      })
    )
    expect(getByTestId('NeeruWithdrawReview/EarlyCharge')).toHaveTextContent(
      /earnFlow\.review\.earlyChargeSub, /
    )
    expect(getByTestId('NeeruWithdrawReview/Invested/value')).toHaveTextContent('COP$10.000')
  })

  it('shows no percentage when the penalty rate is missing', () => {
    const p = position({
      currentPayoutIfClosed: {
        ...position().currentPayoutIfClosed,
        isEarly: true,
        penaltyBps: null,
      },
    })
    const { getByTestId } = renderScreen(p)
    expect(getByTestId('NeeruWithdrawReview/EarlyCharge/value')).toHaveTextContent('-COP$17')
    expect(getByTestId('NeeruWithdrawReview/EarlyCharge')).not.toHaveTextContent(/earlyChargeSub/)
  })

  it('holds the withdraw and refetches while the payout figures are missing', () => {
    const p = position({
      currentPayoutIfClosed: {
        ...position().currentPayoutIfClosed,
        isEarly: true,
        penaltyBps: null,
        interestAfterPenalty: null,
        total: null,
      },
    })
    const { getByTestId, store } = renderScreen(p)
    expect(getByTestId('NeeruWithdrawReview/PayoutUpdating')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/YouGet/value')).toHaveTextContent('--')
    expect(getByTestId('NeeruWithdrawReview/EarlyCharge/value')).toHaveTextContent('--')
    expect(getByTestId('NeeruWithdrawReview/Confirm')).toHaveTextContent(
      'earnFlow.holding.withdraw'
    )
    expect(store.getActions()).toEqual([fetchPositionsStart()])
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    expect(store.getActions()).toEqual([fetchPositionsStart()])
  })

  it('holds the withdraw when the position interest is unknown', () => {
    const { getByTestId } = renderScreen(position({ accruedInterest: null }))
    expect(getByTestId('NeeruWithdrawReview/PayoutUpdating')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/YouGet/value')).toHaveTextContent('--')
  })

  it('shows -- for what is lost on the deposit-only withdraw when the interest is unknown', () => {
    const { getByTestId } = renderScreen(position({ accruedInterest: null }), {}, true)
    expect(getByTestId('NeeruWithdrawReview/Lose/value')).toHaveTextContent('--')
    expect(getByTestId('NeeruWithdrawReview/LoseWarning')).toHaveTextContent(
      'earnFlow.review.loseWarningNoAmount'
    )
    expect(getByTestId('NeeruWithdrawReview/YouGet/value')).toHaveTextContent('COP$10.000')
  })

  it('holds a matured withdraw when the earned interest is missing', () => {
    const p = position({
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, interest: null, total: null },
    })
    const { getByTestId } = renderScreen(p)
    expect(getByTestId('NeeruWithdrawReview/Earned/value')).toHaveTextContent('--')
    expect(getByTestId('NeeruWithdrawReview/PayoutUpdating')).toBeTruthy()
  })

  it('shows how long is left before a free withdraw on an early withdraw', () => {
    const p = position({
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, isEarly: true },
    })
    const { getByTestId } = renderScreen(p)
    expect(getByTestId('NeeruWithdrawReview/Plazo')).toHaveTextContent(
      /earnFlow\.plazo\.daysLeft, \{"count":10\}/
    )
    expect(getByTestId('NeeruWithdrawReview/FreeFrom')).toHaveTextContent(
      /earnFlow\.plazo\.waitFree/
    )
  })

  it('shows the free window days left on a matured withdraw', () => {
    const p = position({
      status: 'claimable',
      endTs: NOW_SECONDS - 2 * 86400,
      freeUntilTs: NOW_SECONDS + 5 * 86400,
    })
    const { getByTestId, queryByTestId } = renderScreen(p)
    expect(getByTestId('NeeruWithdrawReview/FreeLeft')).toHaveTextContent(
      /earnFlow\.plazo\.freeLeft, \{"count":5/
    )
    expect(queryByTestId('NeeruWithdrawReview/EarlyCharge')).toBeNull()
  })

  it('says the withdraw stays free while the renewal is pending', () => {
    const p = position({ status: 'pending', endTs: NOW_SECONDS - 8 * 86400 })
    const { getByTestId } = renderScreen(p)
    expect(getByTestId('NeeruWithdrawReview/FreeLeft')).toHaveTextContent(
      /earnFlow\.plazo\.renewingSub/
    )
  })

  it('refreshes a pending renewal and blocks the withdraw when the position is gone', () => {
    const p = position({ status: 'pending', endTs: NOW_SECONDS - 8 * 86400 })
    const { getByTestId, store } = renderScreen(p, { fetchStatus: 'success', positions: [] })
    expect(store.getActions().map((action: { type: string }) => action.type)).toContain(
      fetchPositionsStart().type
    )
    expect(getByTestId('NeeruWithdrawReview/RenewedAlready')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/Confirm')).toBeDisabled()
  })

  it('says the list is updating but keeps confirm open', () => {
    const { getByTestId } = renderScreen(position(), {
      lastSyncedAt: '2000-01-01T00:00:00.000Z',
    })
    expect(getByTestId('NeeruWithdrawReview/ListBehind')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/Confirm')).not.toBeDisabled()
  })

  it('lets a pending renewal withdraw once the refresh still lists the position', () => {
    const p = position({ status: 'pending', endTs: NOW_SECONDS - 8 * 86400 })
    const { queryByTestId, getByTestId } = renderScreen(p, {
      fetchStatus: 'success',
      positions: [p],
    })
    expect(queryByTestId('NeeruWithdrawReview/RenewedAlready')).toBeNull()
    expect(getByTestId('NeeruWithdrawReview/Confirm')).not.toBeDisabled()
  })

  it('keeps a pending renewal withdraw blocked when the refresh fails and lets the user retry', () => {
    const p = position({ status: 'pending', endTs: NOW_SECONDS - 8 * 86400 })
    const { getByTestId, getByText, queryByTestId, store } = renderScreen(p, {
      fetchStatus: 'error',
      positions: [p],
    })
    expect(queryByTestId('NeeruWithdrawReview/RenewedAlready')).toBeNull()
    expect(getByTestId('NeeruWithdrawReview/RenewalCheckFailed')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/Confirm')).toBeDisabled()
    const fetches = () =>
      store
        .getActions()
        .filter((action: { type: string }) => action.type === fetchPositionsStart().type).length
    expect(fetches()).toBe(1)
    fireEvent.press(getByText('earnFlow.plazo.retry'))
    expect(fetches()).toBe(2)
    expect(getByTestId('NeeruWithdrawReview/Confirm')).toBeDisabled()
  })

  it('warns about the first day on a Flexible position under 24 hours', () => {
    const p = position({ category: 0, startTs: NOW_SECONDS - 3600 })
    const { getByTestId } = renderScreen(p)
    expect(getByTestId('NeeruWithdrawReview/FlexUnder24h')).toBeTruthy()
  })

  it('blocks the withdraw when there is no balance for the fee', () => {
    mockFeeCurrencyBalance = 0
    const { getByTestId, store } = renderScreen(position())
    expect(getByTestId('NeeruWithdrawReview/NoFeeBalance')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/Confirm')).toBeDisabled()
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    expect(store.getActions()).toEqual([])
  })

  it('does not start while another withdraw is running', () => {
    const { getByTestId } = renderScreen(position(), {
      closeStatus: 'loading',
      closingPositionId: 'pos-2',
    })
    expect(getByTestId('NeeruWithdrawReview/Confirm')).toBeDisabled()
  })

  it('ignores a result from an earlier withdraw', () => {
    const { queryByTestId, getByTestId } = renderScreen(position(), { closeStatus: 'success' })
    expect(queryByTestId('NeeruWithdrawReview/Success')).toBeNull()
    expect(getByTestId('NeeruWithdrawReview/Box')).toBeTruthy()
  })

  it('shows progress, then success, after a start here', () => {
    const { getByTestId, rerenderWith } = renderScreen(position())
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    rerenderWith({ closeStatus: 'loading', closingPositionId: 'pos-1' })
    expect(getByTestId('NeeruWithdrawReview/Loading')).toBeTruthy()
    expect(mockNavigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false })
    expect(pressAndroidBack()).toBe(true)
    expect(popToScreen).not.toHaveBeenCalled()
    rerenderWith({ closeStatus: 'success' })
    expect(getByTestId('NeeruWithdrawReview/Success')).toBeTruthy()
    fireEvent.press(getByTestId('NeeruWithdrawReview/Done'))
    expect(popToScreen).toHaveBeenCalledWith(Screens.EarnHome)
    expect(navigate).toHaveBeenCalledWith(Screens.EarnHome, { activeEarnTab: EarnTabType.MyPools })
  })

  it('Android back after success goes to the investments, not the review', () => {
    const { getByTestId, rerenderWith } = renderScreen(position())
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    rerenderWith({ closeStatus: 'success' })
    expect(pressAndroidBack()).toBe(true)
    expect(popToScreen).toHaveBeenCalledWith(Screens.EarnHome)
    expect(navigate).toHaveBeenCalledWith(Screens.EarnHome, { activeEarnTab: EarnTabType.MyPools })
  })

  it('lets Android back leave the review before anything was sent', () => {
    renderScreen(position())
    expect(pressAndroidBack()).toBe(false)
  })

  it('offers retry on a failure where nothing moved', () => {
    const { getByTestId, rerenderWith } = renderScreen(position())
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    const store = rerenderWith({ closeStatus: 'error', lastError: 'boom' })
    expect(getByTestId('NeeruWithdrawReview/Error')).toBeTruthy()
    fireEvent.press(getByTestId('NeeruWithdrawReview/Retry'))
    expect(store.getActions()).toEqual([closePositionStart({ positionId: 'pos-1' })])
  })

  it('shows pending without retry when the outcome is unknown', () => {
    const { getByTestId, queryByTestId, rerenderWith } = renderScreen(position())
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    const store = rerenderWith({ closeStatus: 'error', lastError: NEERU_OUTCOME_UNKNOWN_ERROR })
    expect(getByTestId('NeeruWithdrawReview/Pending')).toBeTruthy()
    expect(queryByTestId('NeeruWithdrawReview/Retry')).toBeNull()
    expect(pressAndroidBack()).toBe(true)
    expect(store.getActions()).toEqual([fetchPositionsStart()])
    expect(popToScreen).toHaveBeenCalledWith(Screens.EarnHome)
  })

  it('keeps pending and asks for no list once the withdraw started, even when the list is behind', async () => {
    jest.useFakeTimers()
    const stale = { lastSyncedAt: '2000-01-01T00:00:00.000Z' }
    const { getByTestId, queryByTestId, rerenderWith } = renderScreen(position(), stale)
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    const store = rerenderWith({
      ...stale,
      closeStatus: 'error',
      lastError: NEERU_OUTCOME_UNKNOWN_ERROR,
    })
    await act(async () => {
      jest.advanceTimersByTime(60_000)
    })
    expect(getByTestId('NeeruWithdrawReview/Pending')).toBeTruthy()
    expect(queryByTestId('NeeruWithdrawReview/Retry')).toBeNull()
    expect(store.getActions()).toEqual([])
    jest.useRealTimers()
  })

  it('tells the user when the position was already withdrawn', () => {
    const { getByTestId, rerenderWith } = renderScreen(position())
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    const store = rerenderWith({ closeStatus: 'error', lastError: NEERU_ALREADY_CLOSED_ERROR })
    expect(getByTestId('NeeruWithdrawReview/AlreadyClosed')).toBeTruthy()
    fireEvent.press(getByTestId('NeeruWithdrawReview/Done'))
    expect(store.getActions()).toEqual([fetchPositionsStart()])
    expect(navigate).toHaveBeenCalledWith(Screens.EarnHome, { activeEarnTab: EarnTabType.MyPools })
  })

  it('switches to the deposit-only withdraw when the pool cannot pay earnings', () => {
    const { getByTestId, getByText, rerenderWith } = renderScreen(position())
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    const store = rerenderWith({ closeStatus: 'error', lastError: NEERU_LOW_POOL_ERROR })
    expect(store.getActions()).toEqual([closePositionCancel()])
    const idleStore = rerenderWith({ closeStatus: 'idle', lastError: NEERU_LOW_POOL_ERROR })
    expect(getByText('neeruVaults.emergencyCloseSheet.title')).toBeTruthy()
    expect(getByTestId('NeeruWithdrawReview/Lose/value')).toHaveTextContent('-COP$83')
    expect(getByTestId('NeeruWithdrawReview/YouGet/value')).toHaveTextContent('COP$10.000')
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    expect(idleStore.getActions()).toEqual([emergencyCloseStart({ positionId: 'pos-1' })])
  })

  it('opens directly as deposit-only when asked', () => {
    const { getByTestId, store } = renderScreen(position(), {}, true)
    expect(getByTestId('NeeruWithdrawReview/LoseWarning')).toBeTruthy()
    fireEvent.press(getByTestId('NeeruWithdrawReview/Confirm'))
    expect(store.getActions()).toEqual([emergencyCloseStart({ positionId: 'pos-1' })])
  })

  it('uses the latest fetched values for the position', () => {
    const fresh = position({
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, total: '10100' },
    })
    const { getByTestId } = renderScreen(position(), { positions: [fresh] })
    expect(getByTestId('NeeruWithdrawReview/YouGet/value')).toHaveTextContent('COP$10.100')
    expect(new BigNumber(fresh.currentPayoutIfClosed.total ?? NaN).toNumber()).toBe(10100)
  })
})
