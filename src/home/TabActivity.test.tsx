import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { FetchMock } from 'jest-fetch-mock/types'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { HomeEvents } from 'src/analytics/Events'
import TabActivity from 'src/home/TabActivity'
import { RootState } from 'src/redux/reducers'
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

describe('TabActivity', () => {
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
      ...storeOverrides,
    })

    const tree = render(
      <Provider store={store}>
        <MockedNavigator component={TabActivity} params={screenParams} />
      </Provider>
    )

    return {
      store,
      tree,
      ...tree,
    }
  }

  it('renders activity tab correctly and fires initial actions', async () => {
    const { store } = renderScreen()

    await waitFor(() =>
      expect(store.getActions().map((action) => action.type)).toEqual(
        expect.arrayContaining(['HOME/REFRESH_BALANCES'])
      )
    )
  })

  it('keeps the quick actions reachable from Movimientos', () => {
    const { getByTestId } = renderScreen()
    expect(getByTestId('Header/SendMoney')).toBeTruthy()
    expect(getByTestId('Header/ReceiveMoney')).toBeTruthy()
  })

  it('filters with single-select chips; tapping the selected one goes back to Todos', () => {
    const { getByText } = renderScreen()
    expect(getByText('activityTab.filter.all')).toBeTruthy()
    fireEvent.press(getByText('activityTab.filter.sent'))
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(HomeEvents.activity_filter_changed, {
      filter: 'sent',
    })
    fireEvent.press(getByText('activityTab.filter.sent'))
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(HomeEvents.activity_filter_changed, {
      filter: 'all',
    })
  })

  it('shows the offline notice only when the network is down', () => {
    expect(renderScreen().queryByTestId('TabActivity/OfflineBar')).toBeNull()
    expect(
      renderScreen({ networkInfo: { connected: false } }).getByTestId('TabActivity/OfflineBar')
    ).toBeTruthy()
  })
})
