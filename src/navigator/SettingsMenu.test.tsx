import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import { clearStoredAccount } from 'src/account/actions'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import SettingsMenu from 'src/navigator/SettingsMenu'
import MockedNavigator from 'test/MockedNavigator'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { createMockStore } from 'test/utils'
import { mockE164Number } from 'test/values'

jest.mock('src/statsig', () => ({
  ...jest.requireActual('src/statsig/__mocks__/index'),
  getFeatureGate: jest.fn().mockReturnValue(false),
  getMultichainFeatures: jest.fn(() => ({
    showBalances: ['celo-mainnet'],
  })),
}))

describe('SettingsMenu', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('shows the expected menu items', () => {
    const store = createMockStore()
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )
    expect(getByTestId('SettingsMenu/Address')).toBeTruthy()
    expect(getByTestId('SettingsMenu/Preferences')).toBeTruthy()
    expect(getByTestId('SettingsMenu/Security')).toBeTruthy()
    expect(getByTestId('SettingsMenu/ConnectedDapps')).toBeTruthy()
    expect(getByTestId('SettingsMenu/Help')).toBeTruthy()
    expect(getByTestId('SettingsMenu/Legal')).toBeTruthy()
    expect(getByTestId('SettingsMenu/Version')).toBeTruthy()
  })
  it('shows the full address and the unsaved-phrase notice only when the phrase is not saved', () => {
    const address = '0x0000000000000000000000000000000000007e57'
    const unsaved = render(
      <Provider
        store={createMockStore({ web3: { account: address }, account: { backupCompleted: false } })}
      >
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )
    expect(unsaved.getByTestId('SettingsMenu/Address/Value')).toHaveTextContent(address)
    expect(unsaved.getByTestId('SettingsMenu/BackupNotice')).toBeTruthy()
    expect(unsaved.getByTestId('SettingsMenu/Security/Unsaved')).toBeTruthy()

    const saved = render(
      <Provider
        store={createMockStore({ web3: { account: address }, account: { backupCompleted: true } })}
      >
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )
    expect(saved.queryByTestId('SettingsMenu/BackupNotice')).toBeFalsy()
    expect(saved.queryByTestId('SettingsMenu/Security/Unsaved')).toBeFalsy()
  })

  it('hides Tu nivel when every ramp is off', () => {
    const { queryByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )
    expect(queryByTestId('SettingsMenu/Level')).toBeNull()
  })

  it.each([
    StatsigFeatureGates.SHOW_TUCOPRAMP_ONRAMP,
    StatsigFeatureGates.SHOW_TUCOPRAMP_OFFRAMP,
    StatsigFeatureGates.SHOW_BRIDGERAMP_ONRAMP,
    StatsigFeatureGates.SHOW_BRIDGERAMP_OFFRAMP,
  ])('shows Tu nivel with only %s on and opens the level screen', (gate) => {
    jest.mocked(getFeatureGate).mockImplementation((g) => g === gate)
    const { getByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )
    fireEvent.press(getByTestId('SettingsMenu/Level'))
    expect(navigate).toHaveBeenCalledWith(Screens.RampLevelScreen)
    jest.mocked(getFeatureGate).mockReturnValue(false)
  })

  it('does not show username if not set', () => {
    const store = createMockStore({
      account: {
        name: '',
      },
    })
    const { queryByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )
    expect(queryByTestId('SettingsMenu/Username')).toBeFalsy()
  })

  it('menu items navigate to appropriate screens', () => {
    const store = createMockStore()
    const { getByTestId } = render(
      <Provider store={store}>
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )

    fireEvent.press(getByTestId('SettingsMenu/Address'))
    fireEvent.press(getByTestId('SettingsMenu/Help'))
    fireEvent.press(getByTestId('SettingsMenu/Legal'))
    fireEvent.press(getByTestId('SettingsMenu/ConnectedDapps'))
    fireEvent.press(getByTestId('SettingsMenu/Preferences'))
    fireEvent.press(getByTestId('SettingsMenu/Security'))

    expect(navigate).toHaveBeenCalledTimes(6)

    expect(navigate).toHaveBeenNthCalledWith(1, Screens.QRNavigator, {
      screen: Screens.QRCode,
      params: { showSecureSendStyling: true },
    })
    expect(navigate).toHaveBeenNthCalledWith(2, Screens.SupportContact)
    expect(navigate).toHaveBeenNthCalledWith(3, Screens.LegalSubmenu)
    expect(navigate).toHaveBeenNthCalledWith(4, Screens.WalletConnectSessions)
    expect(navigate).toHaveBeenNthCalledWith(5, Screens.PreferencesSubmenu)
    expect(navigate).toHaveBeenNthCalledWith(6, Screens.SecuritySubmenu)
  })

  // Dev mode menu is currently commented out in the source
  // eslint-disable-next-line jest/no-disabled-tests
  it.skip('renders the dev mode menu', () => {
    const mockAddress = '0x0000000000000000000000000000000000007e57'
    const store = createMockStore({
      account: {
        devModeActive: true,
        e164PhoneNumber: mockE164Number,
      },
      web3: {
        account: mockAddress,
      },
      app: {
        sessionId: 'sessionId',
      },
    })
    const { getByText } = render(
      <Provider store={store}>
        <MockedNavigator component={SettingsMenu}></MockedNavigator>
      </Provider>
    )

    expect(getByText('Session ID: sessionId')).toBeTruthy() // matches store mocks
    expect(getByText('Statsig Stable ID: stableId')).toBeTruthy() // matches Statsig mocks

    store.clearActions()
    fireEvent.press(getByText('App Quick Reset'))
    expect(store.getActions()).toEqual([clearStoredAccount(mockAddress)])
  })
})
