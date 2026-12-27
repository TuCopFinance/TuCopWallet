import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { fetchGoldPrice } from 'src/gold/slice'
import { FetchMock } from 'jest-fetch-mock/types'
import * as React from 'react'
import { Provider } from 'react-redux'
import TabHome from 'src/home/TabHome'
import { navigate } from 'src/navigator/NavigationService'
import { RootState } from 'src/redux/reducers'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'
import MockedNavigator from 'test/MockedNavigator'
import { RecursivePartial, createMockStore } from 'test/utils'

jest.mock('src/web3/networkConfig', () => {
  const originalModule = jest.requireActual('src/web3/networkConfig')
  return {
    ...originalModule,
    __esModule: true,
    default: {
      ...originalModule.default,
      defaultNetworkId: 'celo-mainnet',
    },
  }
})

const copmTokenId = networkConfig.copmTokenId
const usdtTokenId = networkConfig.usdtTokenId

const mockBalances = {
  tokens: {
    tokenBalances: {
      [copmTokenId]: {
        name: 'COPm',
        networkId: NetworkId['celo-mainnet'],
        tokenId: copmTokenId,
        address: copmTokenId.split(':')[1],
        symbol: 'COPm',
        decimals: 18,
        balance: '100',
        priceUsd: '0.00025',
        priceFetchedAt: Date.now(),
        isCashInEligible: true,
        isCashOutEligible: true,
      },
      [usdtTokenId]: {
        name: 'USDT',
        networkId: NetworkId['celo-mainnet'],
        tokenId: usdtTokenId,
        address: usdtTokenId.split(':')[1],
        symbol: 'USDT',
        decimals: 6,
        balance: '10',
        priceUsd: '1',
        priceFetchedAt: Date.now(),
        isFeeCurrency: false,
        isCashInEligible: true,
        isCashOutEligible: true,
      },
    },
  },
}

jest.mock('src/fiatExchanges/utils', () => ({
  ...(jest.requireActual('src/fiatExchanges/utils') as any),
  fetchProviders: jest.fn(),
}))

jest.mock('src/tokens/hooks', () => ({
  ...jest.requireActual('src/tokens/hooks'),
  useUSDT: () => ({
    tokenId: 'celo-mainnet:0xd077a400968890eacc75cdc901f0356c943e4fdb',
    symbol: 'USDT',
  }),
}))

describe('TabHome', () => {
  const mockFetch = fetch as FetchMock

  beforeEach(() => {
    jest.clearAllMocks()
    mockFetch.mockResponse(
      JSON.stringify({
        data: {
          tokenTransactionsV2: {
            transactions: [],
          },
        },
      })
    )
  })

  function renderScreen(storeOverrides: RecursivePartial<RootState> = {}, screenParams = {}) {
    const store = createMockStore({
      ...mockBalances,
      ...storeOverrides,
    })

    const tree = render(
      <Provider store={store}>
        <MockedNavigator component={TabHome} params={screenParams} />
      </Provider>
    )

    return {
      store,
      tree,
      ...tree,
    }
  }

  it('renders home tab correctly and fires initial actions', async () => {
    const { store } = renderScreen({
      app: {
        phoneNumberVerified: true,
      },
      recipients: {
        phoneRecipientCache: {},
      },
    })

    await waitFor(() =>
      expect(store.getActions().map((action) => action.type)).toEqual(
        expect.arrayContaining([
          'HOME/VISIT_HOME',
          'HOME/REFRESH_BALANCES',
          fetchGoldPrice.type,
          'IDENTITY/IMPORT_CONTACTS',
        ])
      )
    )
  })

  it("doesn't import contacts if number isn't verified", async () => {
    const { store } = renderScreen({
      app: {
        phoneNumberVerified: false,
      },
      recipients: {
        phoneRecipientCache: {},
      },
    })

    await waitFor(() =>
      expect(store.getActions().map((action) => action.type)).toEqual(
        expect.arrayContaining(['HOME/VISIT_HOME', 'HOME/REFRESH_BALANCES'])
      )
    )
  })

  it('shows the quick actions inside Inicio', () => {
    const { getByTestId } = renderScreen()
    expect(getByTestId('Header/SendMoney')).toBeTruthy()
  })

  it('shows the last saved balance with a notice when offline', () => {
    const { getByTestId, store } = renderScreen({ networkInfo: { connected: false } })
    expect(getByTestId('TabHome/OfflineBar')).toBeTruthy()
    fireEvent.press(getByTestId('TabHome/OfflineRetry'))
    expect(store.getActions().map((action) => action.type)).toContain('HOME/REFRESH_BALANCES')
  })

  it('asks to save the recovery phrase until the backup is done', () => {
    expect(
      renderScreen({ account: { backupCompleted: false } }).queryByTestId('FlatCard/Backup')
    ).toBeTruthy()
    expect(
      renderScreen({ account: { backupCompleted: true } }).queryByTestId('FlatCard/Backup')
    ).toBeNull()
  })

  it('offers to top up an empty wallet', () => {
    const empty = {
      tokens: {
        tokenBalances: {
          [copmTokenId]: { ...mockBalances.tokens.tokenBalances[copmTokenId], balance: '0' },
          [usdtTokenId]: { ...mockBalances.tokens.tokenBalances[usdtTokenId], balance: '0' },
        },
      },
    }
    const { getByTestId, queryByTestId } = renderScreen(empty)
    expect(getByTestId('TabHome/EmptyRecharge')).toBeTruthy()
    fireEvent.press(getByTestId('TabHome/EmptyReceive'))
    expect(navigate).toHaveBeenCalledWith('QRNavigator', { screen: 'QRCode' })
    expect(queryByTestId('TabHome/MyMoney')).toBeNull()
    expect(getByTestId('AlianzasRow')).toBeTruthy()
  })

  it('opens all movements from Inicio', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('TabHome/LastMovementsTitle/Action'))
    expect(navigate).toHaveBeenCalledWith('TabActivity')
  })

  it('shows the four money tiles and opens each one', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('MoneyTile/pesos'))
    expect(navigate).toHaveBeenLastCalledWith('MyMoney')
    fireEvent.press(getByTestId('MoneyTile/dollars'))
    expect(navigate).toHaveBeenLastCalledWith('MyMoney')
    fireEvent.press(getByTestId('MoneyTile/gold'))
    expect(navigate).toHaveBeenLastCalledWith('GoldHome')
    fireEvent.press(getByTestId('MoneyTile/investments'))
    expect(navigate).toHaveBeenLastCalledWith('EarnHome')
  })

  it('says the total only counts Pesos when there is no dollar rate', () => {
    const { getByTestId } = renderScreen({
      localCurrency: { usdToLocalRate: null },
    } as never)
    expect(getByTestId('TabHome/BalanceBlock')).toHaveTextContent(/tabHome\.totalWithoutDollars/)
    expect(getByTestId('MoneyTile/dollars')).toBeTruthy()
  })

  it('opens Alianzas from its row', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('AlianzasRow'))
    expect(navigate).toHaveBeenCalledWith('Alianzas')
  })

  it('shows Recargar, Retirar, Enviar and Recibir in the balance block', () => {
    const { getByTestId } = renderScreen()
    for (const id of [
      'Header/AddCOPm',
      'Header/SpendMoney',
      'Header/SendMoney',
      'Header/ReceiveMoney',
    ]) {
      expect(getByTestId(id)).toBeTruthy()
    }
    fireEvent.press(getByTestId('Header/ReceiveMoney'))
    expect(navigate).toHaveBeenCalledWith('QRNavigator', { screen: 'QRCode' })
  })
})
