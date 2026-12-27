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

  it('shows the term intro with rate, example and rules when there are no positions', () => {
    const { getByTestId, getByText, navigation } = renderScreen()
    expect(getByTestId('NeeruVaultDetail.EmptyState')).toBeTruthy()
    expect(getByTestId('NeeruVaultDetail/Rate')).toHaveTextContent(/12[.,]68/)
    expect(getByTestId('NeeruVaultDetail/Example')).toBeTruthy()
    expect(getByText('earnFlow.intro.ruleEstimated')).toBeTruthy()
    expect(navigation.setOptions).toHaveBeenCalledWith({ headerTitle: 'earnFlow.intro.title' })
  })

  it('shows the real early charge and free window before investing', () => {
    const { getByText } = renderScreen()
    expect(getByText(/earnFlow\.intro\.ruleTermWindow, .*"days":7/)).toBeTruthy()
    expect(getByText(/earnFlow\.intro\.ruleTermEarly, .*"percentage":"20"/)).toBeTruthy()
  })

  it('names the early charge without a figure when the catalogue has none', () => {
    const { getByText, queryByText } = renderScreen({ catalogue: catalogueWithoutTerms })
    expect(getByText(/earnFlow\.intro\.ruleTermWindowNoDays/)).toBeTruthy()
    expect(getByText(/earnFlow\.intro\.ruleTermEarlyNoFigure/)).toBeTruthy()
    expect(queryByText(/earnFlow\.intro\.ruleTermEarly, /)).toBeNull()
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

  it('shows the Flexible intro rules', () => {
    const { getByText } = renderScreen({ pool: flexPool })
    expect(getByText('earnFlow.intro.questionFlex')).toBeTruthy()
    expect(getByText('neeruVaults.detail.emptyState.step3Flexible')).toBeTruthy()
    expect(getByText('earnFlow.intro.ruleFlex24h')).toBeTruthy()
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
