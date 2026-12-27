import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import EarnHome from 'src/earn/EarnHome'
import MarranitosContract from 'src/earn/marranitos/MarranitosContract'
import { fetchCatalogueStart } from 'src/earn/neeru/configSlice'
import { fetchPositionsStart, initialState as initialNeeruState } from 'src/earn/neeru/slice'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { EarnTabType } from 'src/earn/types'
import { clearMarranitoStakesCache } from 'src/earn/useInvestments'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { refreshPositions } from 'src/positions/actions'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { NetworkId } from 'src/transactions/types'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import { mockEarnPositions, mockTokenBalances } from 'test/values'

jest.mock('src/statsig')
let mockDollarBalance = new BigNumber(100)
jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useDollarUsdBalance: () => mockDollarBalance,
}))
jest.mock('src/earn/marranitos/MarranitosContract', () => ({
  __esModule: true,
  default: { getUserStakes: jest.fn() },
}))

const NOW_SECONDS = Math.floor(Date.now() / 1000)

const termPool = {
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  positionId: 'celo-mainnet:0x988af5977201a0e988f2c75ea952532f6beb5082:category-1',
  address: '0x988af5977201a0e988f2c75ea952532f6beb5082',
  networkId: NetworkId['celo-mainnet'],
}

const dollarPool = {
  ...mockEarnPositions[0],
  balance: '0',
  positionId: 'celo-mainnet:0x1111111111111111111111111111111111111111',
  address: '0x1111111111111111111111111111111111111111',
  networkId: NetworkId['celo-mainnet'],
}

const position = (overrides: Partial<NeeruIndividualPosition> = {}): NeeruIndividualPosition => ({
  positionId: '1',
  category: 1,
  categoryLabel: '30 dias',
  amount: '10000',
  accruedInterest: '82.5',
  rateValue: '1',
  monthlyRatePercentage: 1.0,
  startTs: NOW_SECONDS - 86400,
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

function getStore({
  status = 'success',
  pools = [termPool, dollarPool],
  positions = [] as NeeruIndividualPosition[],
  optimisticPositions = [] as NeeruIndividualPosition[],
  tokenBalances = mockTokenBalances,
}: {
  status?: 'idle' | 'loading' | 'success' | 'error'
  pools?: any[]
  positions?: NeeruIndividualPosition[]
  optimisticPositions?: NeeruIndividualPosition[]
  tokenBalances?: any
} = {}) {
  return createMockStore({
    tokens: { tokenBalances },
    positions: {
      positions: pools,
      earnPositionIds: pools.map((p) => p.positionId),
      status,
      positionsFetchedAt: Date.now(),
    },
    neeru: { ...initialNeeruState, positions, optimisticPositions, fetchStatus: 'success' },
  } as any)
}

function renderHome(store: ReturnType<typeof getStore>, tab = EarnTabType.AllPools) {
  return render(
    <Provider store={store}>
      <MockedNavigator component={EarnHome} params={{ activeEarnTab: tab }} />
    </Provider>
  )
}

describe('EarnHome', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest
      .mocked(getFeatureGate)
      .mockImplementation(
        (gate) =>
          gate === StatsigFeatureGates.SHOW_NEERU_VAULTS ||
          gate === StatsigFeatureGates.SHOW_DOLLAR_FUNDS
      )
    jest.mocked(MarranitosContract.getUserStakes).mockResolvedValue([])
    clearMarranitoStakesCache()
    mockDollarBalance = new BigNumber(100)
  })

  it('shows the loading rows and no error while the first fetch runs', () => {
    const { getByTestId, queryByTestId } = renderHome(getStore({ status: 'loading', pools: [] }))
    expect(getByTestId('EarnHome/Loading')).toBeTruthy()
    expect(queryByTestId('EarnHome/Error')).toBeNull()
  })

  it('shows the error state with a retry that refetches everything', () => {
    const store = getStore({ status: 'error', pools: [] })
    const { getByTestId } = renderHome(store)
    expect(getByTestId('EarnHome/Error')).toBeTruthy()
    store.clearActions()
    fireEvent.press(getByTestId('EarnHome/Retry'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(EarnEvents.earn_home_error_try_again)
    expect(store.getActions()).toEqual(
      expect.arrayContaining([refreshPositions(), fetchPositionsStart(), fetchCatalogueStart()])
    )
  })

  it('lists the Pesos term and the dollar fund, and opens the term detail', () => {
    const { getByTestId, getByText, queryByTestId, queryByText } = renderHome(getStore())
    expect(getByText('earnFlow.hub.sectionPesos')).toBeTruthy()
    expect(getByText('earnFlow.hub.sectionDollars')).toBeTruthy()
    expect(getByTestId('EarnHome/Term/1')).toBeTruthy()
    expect(getByTestId('EarnHome/Term/1/provider')).toHaveTextContent(
      /earnFlow.intro.byProvider.*"provider":"Neeru Finance"/
    )
    expect(getByTestId('EarnHome/Term/1').props.accessibilityLabel).toMatch(/Neeru Finance/)
    expect(getByTestId(`EarnHome/Fund/${dollarPool.positionId}`)).toBeTruthy()
    expect(queryByTestId('EarnHome/EmptyWallet')).toBeNull()
    expect(queryByText('earnFlow.hub.questionSub')).toBeNull()

    fireEvent.press(getByTestId('EarnHome/Term/1'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarnEvents.earn_pool_card_press,
      expect.objectContaining({ poolId: termPool.positionId })
    )
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruVaultDetail, { pool: termPool })
  })

  it('opens the dollar fund info screen', () => {
    const { getByTestId } = renderHome(getStore())
    fireEvent.press(getByTestId(`EarnHome/Fund/${dollarPool.positionId}`))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnPoolInfoScreen, { pool: dollarPool })
  })

  it('hides the Pesos terms when the gate is off', () => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_DOLLAR_FUNDS)
    const { queryByTestId } = renderHome(getStore())
    expect(queryByTestId('EarnHome/Term/1')).toBeNull()
    expect(queryByTestId('EarnHome/NoneOffered')).toBeNull()
  })

  it('hides the dollar funds when their switch is off and keeps the Pesos terms', () => {
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_NEERU_VAULTS)
    const { getByTestId, queryByTestId } = renderHome(getStore())
    expect(getByTestId('EarnHome/Term/1')).toBeTruthy()
    expect(queryByTestId(`EarnHome/Fund/${dollarPool.positionId}`)).toBeNull()
  })

  it('says there is nothing to invest in when every option is off', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { getByTestId } = renderHome(getStore({ pools: [termPool] }))
    expect(getByTestId('EarnHome/NoneOffered')).toBeTruthy()
  })

  it('keeps a Pesos investment visible with the gate off', async () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const held = position()
    const { getByTestId } = renderHome(getStore({ positions: [held] }), EarnTabType.MyPools)
    await waitFor(() => expect(getByTestId('EarnHome/Holding/Term/1')).toBeTruthy())
    fireEvent.press(getByTestId('EarnHome/Holding/Term/1'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruManagePosition, {
      position: held,
      pool: termPool,
    })
  })

  it('shows the empty wallet notice with recharge and receive', () => {
    mockDollarBalance = new BigNumber(0)
    const { getByTestId } = renderHome(getStore({ tokenBalances: {} }))
    expect(getByTestId('EarnHome/EmptyWallet')).toBeTruthy()
    fireEvent.press(getByTestId('EarnHome/Receive'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
    expect(getByTestId('EarnHome/Recharge')).toBeTruthy()
  })

  it('opens the how it works sheet', () => {
    const { getByTestId, getByText, queryByText } = renderHome(getStore())
    fireEvent.press(getByTestId('LearnMoreCta'))
    expect(AppAnalytics.track).toHaveBeenCalledWith(EarnEvents.earn_home_learn_more_press)
    expect(getByTestId('Earn/Home/LearnMoreBottomSheet')).toBeTruthy()
    expect(getByText('earnFlow.hub.learn.step3')).toBeTruthy()
    expect(queryByText('earnFlow.hub.learn.step4')).toBeNull()
  })

  it('shows the first-time state with no investments', async () => {
    const { getByTestId, getByText } = renderHome(getStore(), EarnTabType.MyPools)
    await waitFor(() => expect(getByTestId('EarnHome/NoInvestments')).toBeTruthy())
    expect(getByText('earnFlow.hub.seeAvailable')).toBeTruthy()
  })

  it('shows the total, next exit and a term row that opens the position', async () => {
    const held = position()
    const { getByTestId, getByText } = renderHome(
      getStore({ positions: [held] }),
      EarnTabType.MyPools
    )
    await waitFor(() =>
      expect(within(getByTestId('EarnHome/Total')).getByText('COP$10.082')).toBeTruthy()
    )
    const total = within(getByTestId('EarnHome/Total'))
    expect(total.getByText('earnFlow.hub.totalEarned, {"amount":"COP$83"}')).toBeTruthy()
    expect(getByTestId('EarnHome/NextExit')).toBeTruthy()
    expect(getByText('earnFlow.hub.investMore')).toBeTruthy()
    expect(getByTestId('EarnHome/Holding/Term/1/plazo')).toHaveTextContent(
      /earnFlow\.plazo\.rowRunning/
    )
    expect(getByTestId('EarnHome/Holding/Term/1/provider')).toHaveTextContent(
      'earnFlow.intro.byProvider, {"provider":"Neeru Finance"}'
    )
    expect(getByTestId('EarnHome/Holding/Term/1').props.accessibilityLabel).toMatch(
      /earnFlow\.plazo\.earned.*Neeru Finance/
    )

    fireEvent.press(getByTestId('EarnHome/Holding/Term/1'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruManagePosition, {
      position: held,
      pool: termPool,
    })
  })

  it('shows -- for the total when dollars are held but the Pesos price is unknown', async () => {
    const { getByTestId } = renderHome(
      getStore({ pools: [termPool, { ...dollarPool, balance: '10' }], positions: [position()] }),
      EarnTabType.MyPools
    )
    await waitFor(() => expect(within(getByTestId('EarnHome/Total')).getByText('--')).toBeTruthy())
    const total = within(getByTestId('EarnHome/Total'))
    expect(total.getByText('earnFlow.hub.totalEarned, {"amount":"--"}')).toBeTruthy()
  })

  it('shows a placeholder for the total while the stakes are loading', async () => {
    jest.mocked(MarranitosContract.getUserStakes).mockReturnValue(new Promise(() => undefined))
    const { getByTestId } = renderHome(getStore({ positions: [position()] }), EarnTabType.MyPools)
    await waitFor(() => expect(getByTestId('EarnHome/Holdings')).toBeTruthy())
    expect(getByTestId('EarnHome/Total/Loading')).toBeTruthy()
    expect(within(getByTestId('EarnHome/Total')).queryByText('--')).toBeNull()
  })

  it('groups several positions of one term and opens the term detail', async () => {
    const { getByTestId, getByText } = renderHome(
      getStore({ positions: [position(), position({ positionId: '2' })] }),
      EarnTabType.MyPools
    )
    await waitFor(() => expect(getByTestId('EarnHome/Holdings')).toBeTruthy())
    expect(getByText('earnFlow.hub.countInvestments, {"count":2}')).toBeTruthy()
    fireEvent.press(getByTestId('EarnHome/Holding/Term/1'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruVaultDetail, { pool: termPool })
  })

  it('shows a deposit in progress first with refresh', async () => {
    const pending = position({ positionId: 'optimistic', optimistic: true, staleOptimistic: true })
    const store = getStore({ optimisticPositions: [pending] })
    const { getByTestId, getByText } = renderHome(store, EarnTabType.MyPools)
    await waitFor(() => expect(getByTestId('EarnHome/PendingDeposit')).toBeTruthy())
    expect(getByText('earnFlow.hub.pending')).toBeTruthy()
    expect(getByText('earnFlow.hub.excludingPendingDeposit')).toBeTruthy()
    expect(getByText('neeruVaults.positionRow.optimisticTakingLong')).toBeTruthy()
    store.clearActions()
    fireEvent.press(getByTestId('EarnHome/Pending/Refresh'))
    expect(store.getActions()).toEqual([fetchPositionsStart()])
  })

  it('shows the stakes error but keeps the rest of the list', async () => {
    jest.mocked(MarranitosContract.getUserStakes).mockRejectedValue(new Error('rpc'))
    const { getByTestId } = renderHome(getStore({ positions: [position()] }), EarnTabType.MyPools)
    await waitFor(() => expect(getByTestId('EarnHome/StakesError')).toBeTruthy())
    expect(getByTestId('EarnHome/Holding/Term/1')).toBeTruthy()
    expect(within(getByTestId('EarnHome/Total')).getByText('--')).toBeTruthy()
  })

  it('shows -- instead of principal only when the earned interest is unknown', async () => {
    const { getByTestId } = renderHome(
      getStore({ positions: [position({ accruedInterest: null })] }),
      EarnTabType.MyPools
    )
    await waitFor(() => expect(getByTestId('EarnHome/Holding/Term/1')).toBeTruthy())
    expect(within(getByTestId('EarnHome/Holding/Term/1')).getByText('--')).toBeTruthy()
    expect(within(getByTestId('EarnHome/Total')).getByText('--')).toBeTruthy()
  })

  it('opens the Marranito withdraw review from its row', async () => {
    jest.mocked(MarranitosContract.getUserStakes).mockResolvedValue([
      {
        amount: BigInt('50000000000000000000000'),
        startTime: BigInt(NOW_SECONDS - 40 * 86400),
        endTime: BigInt(NOW_SECONDS - 10 * 86400),
        duration: BigInt(30 * 86400),
        claimed: false,
      },
    ])
    const { getByTestId } = renderHome(getStore({ positions: [position()] }), EarnTabType.MyPools)
    await waitFor(() => expect(getByTestId('EarnHome/Holding/Marranito/0')).toBeTruthy())
    fireEvent.press(getByTestId('EarnHome/Holding/Marranito/0'))
    expect(navigate).toHaveBeenCalledWith(Screens.MarranitoWithdrawReview, { stakeIndex: 0 })
  })

  it('switches tabs from the footer', async () => {
    const { getByTestId } = renderHome(getStore(), EarnTabType.MyPools)
    await waitFor(() => expect(getByTestId('EarnHome/NoInvestments')).toBeTruthy())
    await act(async () => {
      fireEvent.press(getByTestId('EarnHome/InvestMore'))
    })
    expect(getByTestId('EarnHome/Available')).toBeTruthy()
  })
})
