import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { FetchMock } from 'jest-fetch-mock/types'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { HomeEvents } from 'src/analytics/Events'
import TabActivity from 'src/home/TabActivity'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RootState } from 'src/redux/reducers'
import MockedNavigator from 'test/MockedNavigator'
import { RecursivePartial, createMockStore } from 'test/utils'

jest.mock('src/navigator/NavigationService')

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

  it('links to all orders above the filters', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('TabActivity/AllOrders'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrdersScreen)
  })

  it('shows the orders panel instead of an empty list on the Ordenes chip', () => {
    const { getByText, getByTestId } = renderScreen()
    fireEvent.press(getByText('activityTab.filter.ramps'))
    expect(getByTestId('TransactionFeed/Orders')).toBeTruthy()
    fireEvent.press(getByTestId('TransactionFeed/RampOrders'))
    expect(navigate).toHaveBeenCalledWith(Screens.TuCOPRampOrdersScreen)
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
