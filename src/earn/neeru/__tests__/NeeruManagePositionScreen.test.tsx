import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import NeeruManagePositionScreen from 'src/earn/neeru/NeeruManagePositionScreen'
import { initialState as initialNeeruState } from 'src/earn/neeru/slice'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { NetworkId } from 'src/transactions/types'
import { createMockStore } from 'test/utils'
import { mockEarnPositions, mockTokenBalances } from 'test/values'

jest.mock('src/navigator/NavigationService', () => ({ navigate: jest.fn() }))

const NOW_SECONDS = Math.floor(Date.now() / 1000)

const pool = {
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  networkId: NetworkId['celo-mainnet'],
}

const catalogue = {
  categories: [
    { id: 0, secs: '0', monthlyRatePercentage: 0.76, annualEffectivePercentage: 9.52 },
    { id: 1, secs: '7776000', monthlyRatePercentage: 1, annualEffectivePercentage: 12.68 },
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

function renderScreen(p: NeeruIndividualPosition, positions: NeeruIndividualPosition[] = []) {
  const store = createMockStore({
    tokens: { tokenBalances: mockTokenBalances },
    neeru: { ...initialNeeruState, positions },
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

beforeEach(() => jest.clearAllMocks())

describe('NeeruManagePositionScreen', () => {
  it('shows a running fixed term with invest more first and early withdraw', () => {
    const p = position()
    const { getByTestId, getByText } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/HaveHere/value')).toHaveTextContent('COP$10,083')
    expect(getByTestId('NeeruManagePosition/FreeWindow')).toHaveTextContent(
      /earnFlow\.holding\.startsIn, \{"count":10\}/
    )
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

  it('shows a matured term with withdraw first and no rate row', () => {
    const p = position({
      endTs: NOW_SECONDS - 86400,
      currentPayoutIfClosed: { ...position().currentPayoutIfClosed, isEarly: false },
    })
    const { getByTestId, queryByTestId, getByText } = renderScreen(p)
    expect(getByTestId('NeeruManagePosition/DateLine')).toHaveTextContent(
      /earnFlow\.holding\.maturedOn/
    )
    expect(queryByTestId('NeeruManagePosition/Rate')).toBeNull()
    expect(getByText('earnFlow.holding.withdraw')).toBeTruthy()
  })

  it('shows a Flexible position as available any time', () => {
    const { getByTestId } = renderScreen(position({ category: 0 }))
    expect(getByTestId('NeeruManagePosition/Available')).toBeTruthy()
    expect(getByTestId('NeeruManagePosition/Rate/value')).toHaveTextContent(
      'earnFlow.review.rateEa, {"rate":"9.52"}'
    )
  })

  it('uses the latest fetched values for the position', () => {
    const fresh = position({ accruedInterest: '100' })
    const { getByTestId } = renderScreen(position(), [fresh])
    expect(getByTestId('NeeruManagePosition/Earned/value')).toHaveTextContent('COP$100')
  })
})
