import { fireEvent, render, waitFor } from '@testing-library/react-native'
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

const mockSubsidy = {
  status: 'loading' as string,
  updating: false,
  retry: jest.fn(),
}
jest.mock('src/home/useSubsidyCardStatus', () => ({
  useSubsidyCardStatus: () => mockSubsidy,
}))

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
    mockSubsidy.status = 'loading'
    mockSubsidy.updating = false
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

  it('shows a claimed subsidy as claimed', () => {
    mockSubsidy.status = 'claimed'
    const { getByText } = renderScreen()
    expect(getByText('tabHome.reFiColombiaSubsidies.claimedTitle')).toBeTruthy()
    expect(getByText('tabHome.reFiColombiaSubsidies.claimedSubtitle')).toBeTruthy()
  })

  it('keeps a known claim on screen with "actualizando" while it is re-read', () => {
    mockSubsidy.status = 'claimed'
    mockSubsidy.updating = true
    const { getByText, queryByTestId } = renderScreen()
    expect(getByText('tabHome.reFiColombiaSubsidies.claimedTitle')).toBeTruthy()
    expect(getByText('tabHome.reFiColombiaSubsidies.updating')).toBeTruthy()
    expect(queryByTestId('FlatCard/ReFiColombiaSubsidies/Retry')).toBeNull()
  })

  it('shows a retry, never a guessed status, when the subsidy cannot be read', () => {
    mockSubsidy.status = 'error'
    const { getByText, getByTestId, queryByText } = renderScreen()
    expect(getByText('tabHome.reFiColombiaSubsidies.statusError')).toBeTruthy()
    expect(queryByText('tabHome.reFiColombiaSubsidies.claimedTitle')).toBeNull()
    fireEvent.press(getByTestId('FlatCard/ReFiColombiaSubsidies/Retry'))
    expect(mockSubsidy.retry).toHaveBeenCalledTimes(1)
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
    const { getByTestId } = renderScreen(empty)
    expect(getByTestId('FlatCard/Recharge')).toBeTruthy()
  })

  it('opens all movements from Inicio', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('TabHome/SeeAllMovements'))
    expect(navigate).toHaveBeenCalledWith('TabActivity')
  })

  it('Tapping the Swap card opens the swap screen with Dolares (virtual) as FROM and Pesos as TO', async () => {
    const { getByTestId } = renderScreen()

    fireEvent.press(getByTestId('FlatCard/Swap'))
    // Default direction: Dolares (aggregate) -> Pesos. Users spend their
    // full dollar balance via the multi-swap planner when FROM=virtual,
    // or a single settlement token (USDT) when they drill into a concrete
    // dollar. User can reverse the direction inside the swap screen.
    expect(navigate).toHaveBeenCalledWith('SwapScreenWithBack', {
      fromTokenId: 'virtual:dolares',
      toTokenId: copmTokenId,
    })
  })
})
