import { CommonActions } from '@react-navigation/native'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Provider } from 'react-redux'
import { Screens } from 'src/navigator/Screens'
import TabNavigator from 'src/navigator/TabNavigator'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/swap/SwapScreen', () => () => null)

describe('TabNavigator', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the four tabs with labels', () => {
    const store = createMockStore({})
    const { getByTestId, getByText, queryByText } = render(
      <Provider store={store}>
        <MockedNavigator component={TabNavigator} />
      </Provider>
    )

    expect(getByTestId('Tab/Home')).toContainElement(getByText('bottomTabsNavigator.home.tabName'))
    expect(getByTestId('Tab/Swap')).toContainElement(getByText('bottomTabsNavigator.swap.tabName'))
    expect(getByTestId('Tab/Invest')).toContainElement(
      getByText('bottomTabsNavigator.invest.tabName')
    )
    expect(getByTestId('Tab/Activity')).toContainElement(
      getByText('bottomTabsNavigator.activity.tabName')
    )
    expect(queryByText('bottomTabsNavigator.wallet.tabName')).toBeNull()
  })

  it.each([
    { testId: 'Tab/Swap', expectedScreen: Screens.TabSwap },
    { testId: 'Tab/Invest', expectedScreen: Screens.TabInvest },
    { testId: 'Tab/Activity', expectedScreen: Screens.TabActivity },
  ])(`navigates to non initial screens $expectedScreen`, async ({ testId, expectedScreen }) => {
    const store = createMockStore({})
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TabNavigator} />
      </Provider>
    )

    await fireEvent.press(getByTestId(testId))
    expect(CommonActions.navigate).toHaveBeenCalledWith({
      name: expectedScreen,
      key: expect.stringMatching(new RegExp(`${expectedScreen}-\\S+`)),
    })
  })

  it('does not attempt navigate to current screen', async () => {
    const store = createMockStore({})
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TabNavigator} />
      </Provider>
    )

    await fireEvent.press(getByTestId('Tab/Home'))
    expect(CommonActions.navigate).not.toHaveBeenCalled()
  })
})
