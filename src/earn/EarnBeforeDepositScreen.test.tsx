import { fireEvent, render } from '@testing-library/react-native'
import BigNumber from 'bignumber.js'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import EarnBeforeDepositScreen from 'src/earn/EarnBeforeDepositScreen'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { NetworkId } from 'src/transactions/types'
import { createMockStore } from 'test/utils'
import { mockArbUsdcTokenId, mockEarnPositions, mockTokenBalances } from 'test/values'

jest.mock('src/statsig')
jest.mock('src/fiatExchanges/rampEntry', () => ({ navigateToDeposit: jest.fn() }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useFocusEffect: (cb: () => void) => jest.requireActual('react').useEffect(cb, [cb]),
}))

let mockCopmBalance = new BigNumber(0)
let mockDollars = new BigNumber(0)
jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useCOPm: () => ({
    symbol: 'COPm',
    address: '0xc0',
    balance: mockCopmBalance,
  }),
  useDollarUsdBalance: () => mockDollars,
}))

const pool = {
  ...mockEarnPositions[0],
  appId: 'neeru-vaults',
  positionId: 'celo-mainnet:0x988af5977201a0e988f2c75ea952532f6beb5082:category-1',
  networkId: NetworkId['celo-mainnet'],
  availableShortcutIds: ['deposit', 'swap-deposit'],
}

function renderScreen(screenPool: typeof pool = pool, store = createMockStore({})) {
  const navigation = { setOptions: jest.fn(), replace: jest.fn() }
  const tree = render(
    <Provider store={store}>
      <EarnBeforeDepositScreen
        route={{ params: { pool: screenPool } } as any}
        navigation={navigation as any}
      />
    </Provider>
  )
  return { ...tree, navigation }
}

describe('EarnBeforeDepositScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCopmBalance = new BigNumber(0)
    mockDollars = new BigNumber(0)
    jest.mocked(getFeatureGate).mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_SWAP)
  })

  it('lists swap, recharge and receive, without swap-deposit when the gate is off', () => {
    mockDollars = new BigNumber(20)
    const { getByTestId, queryByTestId, navigation } = renderScreen()
    expect(queryByTestId('EarnBeforeDeposit/SwapAndDeposit')).toBeNull()
    expect(getByTestId('EarnBeforeDeposit/Swap')).toBeTruthy()
    expect(getByTestId('EarnBeforeDeposit/Add')).toBeTruthy()
    expect(getByTestId('EarnBeforeDeposit/Transfer')).toBeTruthy()
    expect(navigation.setOptions).toHaveBeenCalledWith({ headerTitle: 'earnFlow.intro.title' })
    expect(navigation.replace).not.toHaveBeenCalled()
  })

  it('offers swap-deposit with the gate on and dollars held', () => {
    mockDollars = new BigNumber(20)
    jest
      .mocked(getFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_SWAP_AND_DEPOSIT)
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('EarnBeforeDeposit/SwapAndDeposit'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
      pool,
      mode: 'swap-deposit',
      step: { current: 2, total: 3 },
    })
    expect(AppAnalytics.track).toHaveBeenCalledWith(
      EarnEvents.earn_before_deposit_action_press,
      expect.objectContaining({ action: 'SwapAndDeposit', poolId: pool.positionId })
    )
  })

  it('hides swap-deposit without dollars even with the gate on', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true)
    const { queryByTestId } = renderScreen()
    expect(queryByTestId('EarnBeforeDeposit/SwapAndDeposit')).toBeNull()
  })

  it('leaves only recharge and receive when Cambiar is off', () => {
    jest.mocked(getFeatureGate).mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderScreen()
    expect(queryByTestId('EarnBeforeDeposit/Swap')).toBeNull()
    expect(getByTestId('EarnBeforeDeposit/Add')).toBeTruthy()
    expect(getByTestId('EarnBeforeDeposit/Transfer')).toBeTruthy()
  })

  it('routes each option', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('EarnBeforeDeposit/Swap'))
    expect(navigate).toHaveBeenCalledWith(Screens.SwapScreenWithBack, {
      toTokenId: pool.dataProps.depositTokenId,
    })
    fireEvent.press(getByTestId('EarnBeforeDeposit/Add'))
    expect(navigateToDeposit).toHaveBeenCalled()
    fireEvent.press(getByTestId('EarnBeforeDeposit/Transfer'))
    expect(navigate).toHaveBeenCalledWith(Screens.QRNavigator, { screen: Screens.QRCode })
  })

  it('moves on to the amount step once Pesos arrive', () => {
    mockCopmBalance = new BigNumber(1000)
    const { navigation } = renderScreen()
    expect(navigation.replace).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
      pool,
      mode: 'deposit',
      step: { current: 2, total: 3 },
    })
  })
  describe('dollar fund', () => {
    const dollarPool = {
      ...mockEarnPositions[0],
      availableShortcutIds: ['deposit', 'swap-deposit'],
    }
    const storeWithUsdc = (balance: string) =>
      createMockStore({
        tokens: {
          tokenBalances: {
            [mockArbUsdcTokenId]: { ...mockTokenBalances[mockArbUsdcTokenId], balance },
          },
        },
      })

    it('uses the dollar copy and never offers the pesos swap-deposit', () => {
      mockDollars = new BigNumber(20)
      jest.mocked(getFeatureGate).mockReturnValue(true)
      const { getByText, queryByTestId, getByTestId } = renderScreen(
        dollarPool as any,
        storeWithUsdc('0')
      )
      expect(getByText('earnFlow.noBalance.titleDollars')).toBeTruthy()
      expect(queryByTestId('EarnBeforeDeposit/SwapAndDeposit')).toBeNull()
      expect(getByTestId('EarnBeforeDeposit/Swap')).toHaveTextContent(
        /earnFlow.noBalance.swapSubDollars/
      )
    })

    it('moves on once the deposit token arrives, not on Pesos', () => {
      mockCopmBalance = new BigNumber(1000)
      const { navigation } = renderScreen(dollarPool as any, storeWithUsdc('0'))
      expect(navigation.replace).not.toHaveBeenCalled()
      const funded = renderScreen(dollarPool as any, storeWithUsdc('5'))
      expect(funded.navigation.replace).toHaveBeenCalledWith(Screens.EarnEnterAmount, {
        pool: dollarPool,
        mode: 'deposit',
        step: { current: 2, total: 3 },
      })
    })
  })
})
