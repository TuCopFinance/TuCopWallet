import { fireEvent, render, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { navigate, navigateHome } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { Price } from 'src/priceHistory/slice'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import TokenDetailsScreen, { useActions } from 'src/tokens/TokenDetails'
import { TokenBalance } from 'src/tokens/slice'
import { TokenActionName } from 'src/tokens/types'
import { NetworkId } from 'src/transactions/types'
import { ONE_DAY_IN_MILLIS } from 'src/utils/time'
import networkConfig from 'src/web3/networkConfig'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import {
  mockCeloTokenId,
  mockPoofTokenId,
  mockTestTokenTokenId,
  mockTokenBalances,
} from 'test/values'

jest.mock('src/statsig', () => ({
  ...jest.requireActual('src/statsig/__mocks__/index'),
  getMultichainFeatures: jest.fn(() => {
    return {
      showCico: ['celo-mainnet', 'ethereum-mainnet'],
      showSend: ['celo-mainnet', 'ethereum-mainnet'],
      showSwap: ['celo-mainnet', 'ethereum-mainnet'],
      showTransfers: ['celo-mainnet'],
    }
  }),
  getFeatureGate: jest.fn().mockReturnValue(true),
}))

describe('TokenDetails', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })
  it('renders title, balance and token balance item', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: mockTokenBalances[mockPoofTokenId],
        },
      },
    })

    const { getByTestId, getByText, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(getByTestId('TokenDetails/TitleImage')).toBeTruthy()
    expect(getByTestId('TokenDetails/Title')).toHaveTextContent('Poof Governance Token')
    expect(getByTestId('TokenDetails/AssetValue')).toHaveTextContent('COP$0.67')
    expect(getByText('tokenDetails.yourBalance')).toBeTruthy()
    expect(getByTestId('TokenBalanceItem')).toBeTruthy()
    expect(queryByTestId('TokenDetails/LearnMore')).toBeFalsy()
    expect(queryByTestId('TokenDetails/Chart')).toBeFalsy()
  })

  it('renders learn more if token has infoUrl', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: {
            ...mockTokenBalances[mockPoofTokenId],
            infoUrl: 'https://poofToken',
          },
        },
      },
    })

    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(getByTestId('TokenDetails/LearnMore')).toBeTruthy()
    fireEvent.press(getByTestId('TokenDetails/LearnMore'))
    expect(navigate).toHaveBeenCalledWith(Screens.WebViewScreen, { uri: 'https://poofToken' })
  })

  it('renders price unavailable if token price is not present', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: {
            ...mockTokenBalances[mockPoofTokenId],
            priceUsd: undefined,
          },
        },
      },
    })

    const { queryByTestId, getByText, getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(queryByTestId('TokenDetails/PriceDelta')).toBeFalsy()
    expect(getByText('tokenDetails.priceUnavailable')).toBeTruthy()
    expect(getByTestId('TokenDetails/AssetValue')).toHaveTextContent('COP$ --')
  })

  it('renders no price info if historical price info is not available', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: mockTokenBalances[mockPoofTokenId],
        },
      },
    })

    const { queryByTestId, queryByText } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(queryByTestId('TokenDetails/PriceDelta')).toBeFalsy()
    expect(queryByText('tokenDetails.priceUnavailable')).toBeFalsy()
  })

  it('renders no price info if historical price info is out of date', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: {
            ...mockTokenBalances[mockPoofTokenId],
            historicalPricesUsd: {
              lastDay: {
                at: Date.now() - 2 * ONE_DAY_IN_MILLIS,
                price: 1,
              },
            },
          },
        },
      },
    })

    const { queryByTestId, queryByText } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(queryByTestId('TokenDetails/PriceDelta')).toBeFalsy()
    expect(queryByText('tokenDetails.priceUnavailable')).toBeFalsy()
  })

  it('renders price delta if historical price is available and one day old', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: {
            ...mockTokenBalances[mockPoofTokenId],
            historicalPricesUsd: {
              lastDay: {
                at: Date.now() - ONE_DAY_IN_MILLIS,
                price: 1,
              },
            },
          },
        },
      },
    })

    const { getByTestId, queryByText } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(getByTestId('TokenDetails/PriceDelta')).toBeTruthy()
    expect(queryByText('tokenDetails.priceUnavailable')).toBeFalsy()
  })

  it('renders chart loader using blockchain API', () => {
    const store = createMockStore({
      priceHistory: {
        [mockCeloTokenId]: {
          status: 'loading',
        },
      },
    })

    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )

    expect(getByTestId(`PriceHistoryChart/Loader`)).toBeTruthy()
  })

  it('renders chart and celo news using blockchain API', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true) // Use new prices from blockchain API
    const store = createMockStore({
      priceHistory: {
        [mockCeloTokenId]: {
          status: 'success',
          prices: [
            {
              priceFetchedAt: 1700378258000,
              priceUsd: '0.97',
            },
            {
              priceFetchedAt: 1701659858000,
              priceUsd: '1.2',
            },
            {
              priceFetchedAt: 1702941458000,
              priceUsd: '1.4',
            },
          ] as Price[],
        },
      },
    })

    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )

    expect(getByTestId(`TokenDetails/Chart/${mockCeloTokenId}`)).toBeTruthy()
  })

  it('renders celo news when using blockchain API', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true) // Use new prices from blockchain API
    const store = createMockStore({
      priceHistory: {
        [mockCeloTokenId]: {
          status: 'success',
          prices: [
            {
              priceFetchedAt: 1700378258000,
              priceUsd: '0.97',
            },
            {
              priceFetchedAt: 1701659858000,
              priceUsd: '1.2',
            },
            {
              priceFetchedAt: 1702941458000,
              priceUsd: '1.4',
            },
          ] as Price[],
        },
      },
    })

    const { queryByText } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )

    expect(queryByText('celoNews.headerTitle')).toBeTruthy()
  })

  it('does not render chart if no prices are found and error status', () => {
    jest.mocked(getFeatureGate).mockReturnValue(true) // Use new prices from blockchain API
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockCeloTokenId]: mockTokenBalances[mockCeloTokenId],
        },
      },
      priceHistory: {
        [mockCeloTokenId]: {
          status: 'error',
          prices: [],
        },
      },
    })

    const { queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )
    expect(queryByTestId(`TokenDetails/Chart/${mockCeloTokenId}`)).toBeFalsy()
    expect(queryByTestId(`PriceHistoryChart/Loader`)).toBeFalsy()
  })

  it('renders send and swap action only if token has balance, and not a CICO token', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: mockTokenBalances[mockPoofTokenId],
        },
      },
      app: {
        showSwapMenuInDrawerMenu: true,
      },
    })

    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(getByTestId('TokenDetails/Action/Send')).toBeTruthy()
    expect(getByTestId('TokenDetails/Action/Swap')).toBeTruthy()
    expect(queryByTestId('TokenDetails/Action/Add')).toBeFalsy()
    expect(queryByTestId('TokenDetails/Action/Withdraw')).toBeFalsy()
    // More is shown because cashOut tokens now include all tokens with balance > 0
    // (isCashOutEligible check was removed), so showWithdraw is true for POOF
    expect(getByTestId('TokenDetails/Action/More')).toBeTruthy()
  })

  it('renders send and swap action only if token has balance, is swappable and not a CICO token', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockPoofTokenId]: { ...mockTokenBalances[mockPoofTokenId], isSwappable: true },
        },
      },
      app: {
        showSwapMenuInDrawerMenu: true,
      },
    })

    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockPoofTokenId }} />
      </Provider>
    )

    expect(getByTestId('TokenDetails/Action/Send')).toBeTruthy()
    expect(getByTestId('TokenDetails/Action/Swap')).toBeTruthy()
    expect(queryByTestId('TokenDetails/Action/Add')).toBeFalsy()
    expect(queryByTestId('TokenDetails/Action/Withdraw')).toBeFalsy()
    // More is shown because all tokens with balance > 0 are now cashOut/cashIn eligible,
    // giving 4 visible actions (Send, Swap, Add, Withdraw) which exceeds MAX_ACTION_BUTTONS
    expect(getByTestId('TokenDetails/Action/More')).toBeTruthy()
  })

  it('renders send, swap and more if token has balance, is swappable and a CICO token', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockCeloTokenId]: {
            ...mockTokenBalances[mockCeloTokenId],
            balance: '10',
            isSwappable: true,
          },
        },
      },
      app: {
        showSwapMenuInDrawerMenu: true,
      },
    })

    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )

    expect(getByTestId('TokenDetails/Action/Send')).toBeTruthy()
    expect(getByTestId('TokenDetails/Action/Swap')).toBeTruthy()
    expect(queryByTestId('TokenDetails/Action/Add')).toBeFalsy()
    expect(queryByTestId('TokenDetails/Action/Withdraw')).toBeFalsy()
    expect(getByTestId('TokenDetails/Action/More')).toBeTruthy()
  })

  it('renders the default actions for the CICO token with 0 balance', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockCeloTokenId]: {
            ...mockTokenBalances[mockCeloTokenId],
            isSwappable: true,
          },
        },
      },
      app: {
        showSwapMenuInDrawerMenu: true,
      },
    })

    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )

    expect(queryByTestId('TokenDetails/Action/Send')).toBeFalsy()
    expect(getByTestId('TokenDetails/Action/Swap')).toBeTruthy()
    expect(getByTestId('TokenDetails/Action/Add')).toBeTruthy()
    expect(queryByTestId('TokenDetails/Action/Withdraw')).toBeFalsy()
    expect(queryByTestId('TokenDetails/Action/More')).toBeFalsy()
  })

  it('hides swap action and shows more action if token is swappable, has balance and CICO token but swapfeature gate is false', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockCeloTokenId]: {
            ...mockTokenBalances[mockCeloTokenId],
            balance: '10',
            isSwappable: true,
          },
        },
      },
      app: {
        showSwapMenuInDrawerMenu: false,
      },
    })

    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )

    expect(getByTestId('TokenDetails/Action/Send')).toBeTruthy()
    expect(queryByTestId('TokenDetails/Action/Swap')).toBeFalsy()
    expect(getByTestId('TokenDetails/Action/Add')).toBeTruthy()
    expect(getByTestId('TokenDetails/Action/More')).toBeTruthy()
    expect(queryByTestId('TokenDetails/Action/Withdraw')).toBeFalsy()
  })

  it('actions navigate to appropriate screens', async () => {
    jest.mocked(getFeatureGate).mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_SWAP)
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockCeloTokenId]: {
            ...mockTokenBalances[mockCeloTokenId],
            balance: '10',
            isSwappable: true,
          },
        },
      },
      app: {
        showSwapMenuInDrawerMenu: true,
      },
    })

    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: mockCeloTokenId }} />
      </Provider>
    )

    fireEvent.press(getByTestId('TokenDetails/Action/Send'))
    expect(navigate).toHaveBeenCalledWith(Screens.SendSelectRecipient, {
      defaultTokenIdOverride: mockCeloTokenId,
    })
    fireEvent.press(getByTestId('TokenDetails/Action/Swap'))
    expect(navigate).toHaveBeenCalledWith(Screens.SwapScreenWithBack, {
      fromTokenId: mockCeloTokenId,
    })
    fireEvent.press(getByTestId('TokenDetails/Action/More'))
    await waitFor(() => expect(getByTestId('TokenDetailsMoreActions')).toBeTruthy())
    fireEvent.press(getByTestId('TokenDetailsMoreActions/Add'))
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'onramp' })
    // No withdraw ramp gate on: still the ramp chooser (it shows its own empty text).
    fireEvent.press(getByTestId('TokenDetailsMoreActions/Withdraw'))
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
    expect(AppAnalytics.track).toHaveBeenCalledTimes(6) // 4 actions + 1 more action + 1 celo news
  })

  it('renders the send and swap actions for the imported tokens with balance', () => {
    const store = createMockStore({
      tokens: {
        tokenBalances: {
          [mockTestTokenTokenId]: {
            tokenId: mockTestTokenTokenId,
            balance: '10',
            isManuallyImported: true,
            networkId: NetworkId['celo-mainnet'],
            symbol: 'TT',
          },
        },
      },
      app: {
        showSwapMenuInDrawerMenu: true,
      },
    })

    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator
          component={TokenDetailsScreen}
          params={{ tokenId: mockTestTokenTokenId }}
        />
      </Provider>
    )

    expect(getByTestId('TokenDetails/Action/Send')).toBeTruthy()
    expect(getByTestId('TokenDetails/Action/Swap')).toBeTruthy()
    expect(queryByTestId('TokenDetails/Action/Add')).toBeFalsy()
    expect(queryByTestId('TokenDetails/Action/Withdraw')).toBeFalsy()
    // More is shown because imported tokens with balance are now included in
    // cashIn/cashOut selectors, giving 4 visible actions > MAX_ACTION_BUTTONS
    expect(getByTestId('TokenDetails/Action/More')).toBeTruthy()
  })
  describe('Pesos and Dolares detail', () => {
    const copm = {
      tokenId: networkConfig.copmTokenId,
      networkId: NetworkId['celo-mainnet'],
      address: networkConfig.copmTokenId.split(':')[1],
      name: 'COPm',
      symbol: 'COPm',
      decimals: 18,
      priceUsd: '0.00025',
      priceFetchedAt: Date.now(),
    }
    const usdt = {
      tokenId: networkConfig.usdtTokenId,
      networkId: NetworkId['celo-mainnet'],
      address: networkConfig.usdtTokenId.split(':')[1],
      name: 'Tether',
      symbol: 'USDT',
      decimals: 6,
      priceUsd: '1',
      priceFetchedAt: Date.now(),
    }

    function renderDetail(tokenId: string, { copmBalance = '1000', usdtBalance = '5' } = {}) {
      const store = createMockStore({
        tokens: {
          tokenBalances: {
            [copm.tokenId]: { ...copm, balance: copmBalance },
            [usdt.tokenId]: { ...usdt, balance: usdtBalance },
          },
        },
      })
      return render(
        <Provider store={store}>
          <MockedNavigator component={TokenDetailsScreen} params={{ tokenId }} />
        </Provider>
      )
    }

    it('shows the Pesos block with Recargar / Retirar / Enviar / Recibir and a swap row', () => {
      const { getByTestId, queryByTestId, queryByText } = renderDetail(copm.tokenId)
      expect(getByTestId('TokenDetails/AssetValue/Amount')).toHaveTextContent('1,000.00')
      for (const action of ['Add', 'Withdraw', 'Send', 'Receive']) {
        expect(getByTestId(`TokenDetails/Action/${action}`)).toBeTruthy()
      }
      expect(queryByTestId('TokenDetails/Action/More')).toBeNull()
      expect(queryByText('tokenDetails.yourBalance')).toBeNull()
      fireEvent.press(getByTestId('TokenDetails/Action/Swap'))
      expect(navigate).toHaveBeenCalledWith(Screens.SwapScreenWithBack, {
        fromTokenId: copm.tokenId,
        toTokenId: 'virtual:dolares',
      })
      fireEvent.press(getByTestId('TokenDetails/Action/Add'))
      expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'onramp' })
      fireEvent.press(getByTestId('TokenDetails/Action/Withdraw'))
      expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
    })

    it('offers Recargar and Recibir when there are no Pesos', () => {
      const { getByTestId, queryByTestId, getByText } = renderDetail(copm.tokenId, {
        copmBalance: '0',
      })
      expect(getByTestId('TokenDetails/Action/Add')).toBeTruthy()
      expect(getByTestId('TokenDetails/Action/Receive')).toBeTruthy()
      expect(queryByTestId('TokenDetails/Action/Send')).toBeNull()
      expect(queryByTestId('TokenDetails/Action/Withdraw')).toBeNull()
      expect(queryByTestId('TokenDetails/Action/Swap')).toBeNull()
      expect(getByText(/tokenDetails.noMovements/)).toBeTruthy()
    })

    it('shows the Dolares detail for the virtual id', () => {
      const { getByTestId } = renderDetail('virtual:dolares')
      expect(getByTestId('TokenDetails/AssetValue/Amount')).toHaveTextContent('US$5.00')
      expect(getByTestId('TokenDetails/DollarPrice')).toBeTruthy()
      expect(getByTestId('TokenDetails/DollarsDetails')).toBeTruthy()
      fireEvent.press(getByTestId('TokenDetails/Action/Send'))
      expect(navigate).toHaveBeenCalledWith(Screens.SendSelectRecipient, {
        defaultTokenIdOverride: usdt.tokenId,
      })
      fireEvent.press(getByTestId('TokenDetails/Action/Swap'))
      expect(navigate).toHaveBeenCalledWith(Screens.SwapScreenWithBack, {
        fromTokenId: 'virtual:dolares',
        toTokenId: copm.tokenId,
      })
    })

    it('offers Recargar and Recibir when there are no Dolares', () => {
      const { getByTestId, queryByTestId } = renderDetail('virtual:dolares', { usdtBalance: '0' })
      expect(getByTestId('TokenDetails/Action/Add')).toBeTruthy()
      expect(getByTestId('TokenDetails/Action/Receive')).toBeTruthy()
      expect(queryByTestId('TokenDetails/Action/Send')).toBeNull()
      expect(queryByTestId('TokenDetails/Action/Swap')).toBeNull()
    })

    it.each([copm.tokenId, 'virtual:dolares'])(
      'hides only the swap row of %s when Cambiar is off',
      (tokenId) => {
        jest
          .mocked(getFeatureGate)
          .mockImplementation((gate) => gate !== StatsigFeatureGates.SHOW_SWAP)
        const { getByTestId, queryByTestId } = renderDetail(tokenId)
        expect(queryByTestId('TokenDetails/Action/Swap')).toBeNull()
        for (const action of ['Add', 'Withdraw', 'Send', 'Receive']) {
          expect(getByTestId(`TokenDetails/Action/${action}`)).toBeTruthy()
        }
        jest.mocked(getFeatureGate).mockReturnValue(true)
      }
    )

    it('masks the amount when balances are hidden', () => {
      const store = createMockStore({
        app: { hideBalances: true },
        tokens: { tokenBalances: { [copm.tokenId]: { ...copm, balance: '1000' } } },
      })
      const { getByTestId } = render(
        <Provider store={store}>
          <MockedNavigator component={TokenDetailsScreen} params={{ tokenId: copm.tokenId }} />
        </Provider>
      )
      expect(getByTestId('TokenDetails/AssetValue/Amount')).toHaveTextContent('XX.XX')
    })

    it('goes home instead of crashing for an unknown token', () => {
      renderDetail('celo-mainnet:0x0000000000000000000000000000000000000001')
      expect(navigateHome).toHaveBeenCalled()
    })
  })

  describe('ramp entry points', () => {
    const copmToken = {
      tokenId: networkConfig.copmTokenId,
      networkId: NetworkId['celo-mainnet'],
      address: networkConfig.copmTokenId.split(':')[1],
      name: 'COPm',
      symbol: 'COPm',
      decimals: 18,
      balance: '1000',
      priceUsd: '0.00025',
      priceFetchedAt: Date.now(),
      isCashInEligible: true,
      isCashOutEligible: true,
    }

    function getActions(gates: StatsigFeatureGates[], token = copmToken) {
      jest.mocked(getFeatureGate).mockImplementation((gate) => gates.includes(gate))
      const store = createMockStore({
        app: { showSwapMenuInDrawerMenu: true },
        tokens: { tokenBalances: { [token.tokenId]: token } },
      })
      const { result } = renderHook(() => useActions(token as unknown as TokenBalance), {
        wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
      })
      return result.current
    }

    function press(actions: ReturnType<typeof useActions>, name: TokenActionName) {
      const action = actions.find((a) => a.name === name)
      expect(action).toBeDefined()
      action!.onPress()
    }

    afterEach(() => {
      jest.mocked(getFeatureGate).mockReset().mockReturnValue(true)
    })

    it('opens the deposit ramp chooser from "Agregar" on COPm when a deposit ramp is on', () => {
      press(getActions([StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP]), TokenActionName.Add)
      expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'onramp' })
    })

    it('hides "Agregar" on COPm when no deposit ramp is on (COPm is not a cash-in token)', () => {
      const actions = getActions([])
      expect(actions.find((a) => a.name === TokenActionName.Add)).toBeUndefined()
    })

    it('offers Cambiar only while its switch is on', () => {
      const token = { ...copmToken, isSwappable: true }
      const hasSwap = (gates: StatsigFeatureGates[]) =>
        getActions(gates, token).some((a) => a.name === TokenActionName.Swap && a.visible)
      expect(hasSwap([StatsigFeatureGates.SHOW_SWAP])).toBe(true)
      expect(hasSwap([])).toBe(false)
    })

    it('opens the withdraw ramp chooser from "Retirar" when a withdraw ramp is on', () => {
      press(getActions([StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP]), TokenActionName.Withdraw)
      expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'offramp' })
    })
  })
})
