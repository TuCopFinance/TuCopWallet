import { CommonActions } from '@react-navigation/native'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet } from 'react-native'
import { Provider } from 'react-redux'
import { Screens } from 'src/navigator/Screens'
import TabNavigator from 'src/navigator/TabNavigator'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/swap/SwapScreen', () => () => null)

describe('TabNavigator', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getFeatureGate).mockReturnValue(true)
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

  it('hides Cambiar when its switch is off, and opens Inicio if it was asked for', () => {
    jest.mocked(getFeatureGate).mockImplementation((gate) => gate !== StatsigFeatureGates.SHOW_SWAP)
    const { getByTestId, queryByTestId } = render(
      <Provider store={createMockStore({})}>
        <MockedNavigator component={TabNavigator} params={{ initialScreen: Screens.TabSwap }} />
      </Provider>
    )
    expect(queryByTestId('Tab/Swap')).toBeNull()
    expect(getByTestId('Tab/Home').props.accessibilityState).toEqual({ selected: true })
    expect(getByTestId('Tab/Invest')).toBeTruthy()
    expect(getByTestId('Tab/Activity')).toBeTruthy()
  })

  it('does not reserve the library icon box above each label', () => {
    const store = createMockStore({})
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={TabNavigator} />
      </Provider>
    )
    const hidden = getByTestId('Tab/Home').findAll(
      (node) =>
        typeof node.type === 'string' && StyleSheet.flatten(node.props.style)?.display === 'none'
    )
    expect(hidden.length).toBeGreaterThan(0)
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
