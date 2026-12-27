import { fireEvent, render, within } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import NeeruVaultDetailScreen from 'src/earn/neeru/NeeruVaultDetailScreen'
import { fetchPositionsStart, initialState as initialNeeruState } from 'src/earn/neeru/slice'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { NetworkId } from 'src/transactions/types'
import { createMockStore } from 'test/utils'
import { mockEarnPositions, mockTokenBalances } from 'test/values'

jest.mock('src/statsig')
jest.mock('src/navigator/NavigationService', () => ({ navigate: jest.fn() }))

let mockCopmBalance = new BigNumber(0)
const mockNoDollars = new BigNumber(0)
jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useCOPm: () => ({
    ...jest.requireActual('test/values').mockTokenBalances[
      jest.requireActual('test/values').mockCusdTokenId
    ],
    balance: mockCopmBalance,
  }),
  useDollarUsdBalance: () => mockNoDollars,
}))

const NOW_SECONDS = Math.floor(Date.now() / 1000)

const poolFor = (category: number) => ({
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  positionId: `celo-mainnet:0x988af5977201a0e988f2c75ea952532f6beb5082:category-${category}`,
  address: '0x988af5977201a0e988f2c75ea952532f6beb5082',
  networkId: NetworkId['celo-mainnet'],
})
const termPool = poolFor(1)
const flexPool = poolFor(0)

const position = (
  positionId: string,
  overrides: Partial<NeeruIndividualPosition> = {}
): NeeruIndividualPosition => ({
  positionId,
  category: 1,
  categoryLabel: '90 dias',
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

const catalogue = {
  categories: [
    { id: 0, secs: '0', monthlyRatePercentage: 0.76, annualEffectivePercentage: 9.52 },
    {
      id: 1,
      secs: '7776000',
      monthlyRatePercentage: 1,
      annualEffectivePercentage: 12.68,
      penaltyBps: 2000,
      freeWindowSecs: 604800,
    },
  ],
}
const catalogueWithoutTerms = {
  categories: catalogue.categories.map(({ penaltyBps, freeWindowSecs, ...rest }: any) => rest),
}

function renderScreen({
  pool = termPool,
  positions = [] as NeeruIndividualPosition[],
  fetchStatus = 'success',
  catalogue: storeCatalogue = catalogue as object,
} = {}) {
  const store = createMockStore({
    tokens: { tokenBalances: mockTokenBalances },
    neeru: { ...initialNeeruState, positions, fetchStatus },
    neeruConfig: { catalogue: storeCatalogue },
  } as any)
  const navigation = { setOptions: jest.fn() }
  const tree = render(
    <Provider store={store}>
      <NeeruVaultDetailScreen route={{ params: { pool } } as any} navigation={navigation as any} />
    </Provider>
  )
  return { ...tree, store, navigation }
}

describe('NeeruVaultDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getFeatureGate).mockReturnValue(true)
    mockCopmBalance = new BigNumber(0)
  })

  it('shows the term summary with its provider and no rules button when there are no positions', () => {
    const { getByTestId, queryByTestId, navigation } = renderScreen()
    expect(getByTestId('NeeruVaultDetail.EmptyState')).toBeTruthy()
    expect(getByTestId('NeeruVaultDetail/Provider')).toHaveTextContent(
      /earnFlow.intro.byProvider.*"provider":"Neeru Finance"/
    )
    expect(getByTestId('NeeruVaultDetail/Rate')).toHaveTextContent(/12[.,]68/)
    expect(getByTestId('NeeruVaultDetail/Matures')).toBeTruthy()
    expect(getByTestId('NeeruVaultDetail/IfEarly')).toHaveTextContent(
      /earnFlow.review.penaltyPercent.*"percentage":"20"/
    )
    expect(queryByTestId('NeeruVaultDetail/Minimum')).toBeNull()
    expect(queryByTestId('NeeruVaultDetail/Rules')).toBeNull()
    expect(navigation.setOptions).toHaveBeenCalledWith({ headerTitle: 'earnFlow.intro.title' })
  })

  it('shows the minimum from the catalogue', () => {
    const { getByTestId } = renderScreen({
      catalogue: {
        token: { decimals: 18 },
        categories: catalogue.categories.map((c) =>
          c.id === 1 ? { ...c, minAmount: '10000000000000000000000' } : c
        ),
      },
    })
    expect(getByTestId('NeeruVaultDetail/Minimum')).toHaveTextContent(/COP\$10\.000/)
  })

  it('keeps the rows closed and opens them with the real penalty and free window', () => {
    const { getByTestId, queryByTestId, getByText } = renderScreen()
    expect(queryByTestId('NeeruVaultDetail/Penalty/Body')).toBeNull()
    expect(queryByTestId('NeeruVaultDetail/Renewal/Body')).toBeNull()
    fireEvent.press(getByTestId('NeeruVaultDetail/Penalty/Toggle'))
    expect(getByText(/earnFlow\.intro\.penaltyBody, .*"percentage":"20"/)).toBeTruthy()
    expect(getByText(/earnFlow\.intro\.penaltyExample, .*"charge":"COP\$200"/)).toBeTruthy()
    fireEvent.press(getByTestId('NeeruVaultDetail/Renewal/Toggle'))
    expect(getByText(/earnFlow\.rules\.freeWindow, .*"days":7.*noInterestInWindow/)).toBeTruthy()
    fireEvent.press(getByTestId('NeeruVaultDetail/Penalty/Toggle'))
    expect(queryByTestId('NeeruVaultDetail/Penalty/Body')).toBeNull()
  })

  it('names the penalty without a figure when the catalogue has none', () => {
    const { getByTestId, getByText, queryByText } = renderScreen({
      catalogue: catalogueWithoutTerms,
    })
    expect(getByTestId('NeeruVaultDetail/IfEarly')).toHaveTextContent('earnFlow.review.hasPenalty')
    fireEvent.press(getByTestId('NeeruVaultDetail/Penalty/Toggle'))
    fireEvent.press(getByTestId('NeeruVaultDetail/Renewal/Toggle'))
    expect(getByText('earnFlow.intro.penaltyBodyNoFigure')).toBeTruthy()
    expect(queryByText(/penaltyExample/)).toBeNull()
    expect(getByText(/earnFlow\.rules\.freeWindowNoDays/)).toBeTruthy()
  })

  it('opens the provider terms and risks inside the app', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('NeeruVaultDetail/Conditions/Toggle'))
    fireEvent.press(getByTestId('NeeruVaultDetail/Links/Terms'))
    expect(navigate).toHaveBeenCalledWith(Screens.WebViewScreen, {
      uri: 'https://neerufinance.xyz/terms',
    })
    fireEvent.press(getByTestId('NeeruVaultDetail/Links/Risks'))
    expect(navigate).toHaveBeenCalledWith(Screens.WebViewScreen, {
      uri: 'https://neerufinance.xyz/risks',
    })
  })

  it('opens the amount step 2 of 3 when the user has Pesos', () => {
    mockCopmBalance = new BigNumber(5000)
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('NeeruVaultDetail.DepositCta'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
      pool: termPool,
      mode: 'deposit',
      step: { current: 2, total: 3 },
    })
  })

  it('opens the no-Pesos screen when the Pesos balance is zero', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('NeeruVaultDetail.DepositCta'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnBeforeDeposit, { pool: termPool })
  })

  it('shows Flexible without penalty or renewal rows', () => {
    const { getByText, getByTestId, queryByTestId } = renderScreen({ pool: flexPool })
    expect(getByText('earnFlow.intro.questionFlex')).toBeTruthy()
    expect(getByText('earnFlow.intro.withdrawAnytime')).toBeTruthy()
    expect(queryByTestId('NeeruVaultDetail/Matures')).toBeNull()
    expect(queryByTestId('NeeruVaultDetail/Penalty')).toBeNull()
    expect(queryByTestId('NeeruVaultDetail/Renewal')).toBeNull()
    fireEvent.press(getByTestId('NeeruVaultDetail/About/Toggle'))
    expect(getByText('earnFlow.intro.aboutRateFlex')).toBeTruthy()
  })

  it('shows the holdings and opens a position from its row', () => {
    const p1 = position('1')
    const p2 = position('2', { amount: '20000', accruedInterest: '0' })
    const { getByTestId, queryByTestId, navigation } = renderScreen({ positions: [p1, p2] })
    expect(within(getByTestId('NeeruVaultDetail/Total')).getByText(/30[.,]082/)).toBeTruthy()
    expect(getByTestId('NeeruVaultDetail/Position/1')).toBeTruthy()
    expect(getByTestId('NeeruVaultDetail/Position/2')).toBeTruthy()
    expect(queryByTestId('NeeruVaultDetail/Withdraw')).toBeNull()
    expect(navigation.setOptions).toHaveBeenCalledWith({
      headerTitle: expect.not.stringContaining('earnFlow.intro.title'),
    })
    fireEvent.press(getByTestId('NeeruVaultDetail/Position/1'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruManagePosition, {
      position: p1,
      pool: termPool,
    })
  })

  it('adds up a renewal chain: what was put in plus all the interest', () => {
    const p = position('1', {
      amount: '516560',
      accruedInterest: '377',
      renewedFromPositionId: '0',
      originalAmount: '500000',
      capitalizedInterestTotal: '16560',
    })
    const { getByTestId } = renderScreen({ positions: [p] })
    expect(getByTestId('NeeruVaultDetail/Total')).toHaveTextContent('COP$516.937')
    expect(getByTestId('NeeruVaultDetail/Invested/value')).toHaveTextContent('COP$500.000')
    expect(getByTestId('NeeruVaultDetail/Position/1')).toHaveTextContent(
      /earnFlow\.plazo\.earned, \{"amount":"COP\$16\.937"\}/
    )
    expect(getByTestId('NeeruVaultDetail/Position/1')).toHaveTextContent(
      /earnFlow\.holding\.investedAmount, \{"amount":"COP\$500\.000"\}/
    )
  })

  it('invests more from step 1 of 2', () => {
    mockCopmBalance = new BigNumber(5000)
    const { getByTestId } = renderScreen({ positions: [position('1')] })
    fireEvent.press(getByTestId('NeeruVaultDetail.DepositCta'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
      pool: termPool,
      mode: 'deposit',
      step: { current: 1, total: 2 },
      returnTo: 'detail',
    })
  })

  it('with the gate off shows the holdings and no way to invest', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const held = renderScreen({ positions: [position('1')] })
    expect(held.getByTestId('NeeruVaultDetail/Position/1')).toBeTruthy()
    expect(held.queryByTestId('NeeruVaultDetail.DepositCta')).toBeNull()
    held.unmount()
    expect(renderScreen().queryByTestId('NeeruVaultDetail.DepositCta')).toBeNull()
  })

  it('with the gate off Flexible keeps its withdraw', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const p = position('7', { category: 0 })
    const { getByTestId, queryByTestId } = renderScreen({ pool: flexPool, positions: [p] })
    expect(queryByTestId('NeeruVaultDetail.DepositCta')).toBeNull()
    expect(getByTestId('NeeruVaultDetail/Withdraw')).toBeTruthy()
  })

  it('Flexible withdraw opens the position when there is one', () => {
    const p = position('7', { category: 0 })
    const { getByTestId } = renderScreen({ pool: flexPool, positions: [p] })
    fireEvent.press(getByTestId('NeeruVaultDetail/Withdraw'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruManagePosition, {
      position: p,
      pool: flexPool,
    })
  })

  it('Flexible withdraw asks which one when there are several', () => {
    const { getByTestId } = renderScreen({
      pool: flexPool,
      positions: [position('7', { category: 0 }), position('8', { category: 0 })],
    })
    fireEvent.press(getByTestId('NeeruVaultDetail/Withdraw'))
    expect(navigate).toHaveBeenCalledWith(Screens.NeeruWithdrawChoose, { pool: flexPool })
  })

  it('shows the load error instead of the intro and retries', () => {
    const { getByTestId, queryByTestId, getByText, store } = renderScreen({
      fetchStatus: 'error',
    })
    expect(getByTestId('NeeruVaultDetail/LoadError')).toBeTruthy()
    expect(queryByTestId('NeeruVaultDetail.EmptyState')).toBeNull()
    store.clearActions()
    fireEvent.press(getByText('statusStep.retry'))
    expect(store.getActions()).toEqual([fetchPositionsStart()])
  })

  it('does not render the contract address', () => {
    const { queryByText } = renderScreen()
    expect(queryByText(/0x988af5977201a0e988f2c75ea952532f6beb5082/i)).toBeNull()
  })
})
